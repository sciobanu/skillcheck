locals {
  db_host = "/cloudsql/${google_sql_database_instance.main.connection_name}"
}

resource "google_cloud_run_v2_job" "migrate" {
  name                = "skillcheck-migrate"
  location            = var.region
  deletion_protection = false

  template {
    task_count = 1

    template {
      service_account = google_service_account.migrate.email
      max_retries     = 0
      timeout         = "600s"

      volumes {
        name = "cloudsql"
        cloud_sql_instance {
          instances = [google_sql_database_instance.main.connection_name]
        }
      }

      containers {
        image   = local.placeholder_image
        command = ["node", "dist/migrate.js"]

        env {
          name  = "DB_HOST"
          value = local.db_host
        }
        env {
          name  = "DB_NAME"
          value = google_sql_database.skillcheck.name
        }
        env {
          name  = "DB_ADMIN_USER"
          value = "postgres"
        }
        env {
          name = "DB_ADMIN_PASSWORD"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.this["db_admin_password"].secret_id
              version = google_secret_manager_secret_version.db_admin_password.version
            }
          }
        }
        env {
          name = "DB_PASSWORD"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.this["db_app_password"].secret_id
              version = google_secret_manager_secret_version.db_app_password.version
            }
          }
        }

        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }
      }
    }
  }

  lifecycle {
    # scripts/deploy.sh sets the image with gcloud.
    ignore_changes = [
      template[0].template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_project_iam_member.cloudsql_client,
    google_secret_manager_secret_iam_member.access,
    google_sql_database_instance.main, # sets the postgres password
    google_secret_manager_secret_version.db_admin_password,
    google_secret_manager_secret_version.db_app_password,
  ]
}

resource "google_cloud_run_v2_service" "server" {
  name                = "skillcheck"
  location            = var.region
  deletion_protection = false

  template {
    service_account = google_service_account.run.email

    scaling {
      min_instance_count = var.min_instances
      max_instance_count = 1
    }

    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [google_sql_database_instance.main.connection_name]
      }
    }

    containers {
      image = local.placeholder_image

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle = true
      }

      startup_probe {
        http_get {
          path = "/api/health"
        }
      }

      env {
        name  = "DB_HOST"
        value = local.db_host
      }
      env {
        name  = "DB_NAME"
        value = google_sql_database.skillcheck.name
      }
      env {
        name  = "DB_USER"
        value = "skillcheck_app"
      }
      env {
        name  = "APP_URL"
        value = local.app_url
      }
      env {
        name  = "TRUST_PROXY"
        value = "1"
      }
      env {
        name  = "WEB_DIST"
        value = "/app/web"
      }
      env {
        name  = "MAIL_FROM"
        value = var.mail_from
      }
      env {
        name  = "PLATFORM_ADMIN_EMAILS"
        value = var.platform_admin_emails
      }
      env {
        name = "DB_PASSWORD"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["db_app_password"].secret_id
            version = google_secret_manager_secret_version.db_app_password.version
          }
        }
      }
      env {
        name = "SESSION_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["session_secret"].secret_id
            version = google_secret_manager_secret_version.session_secret.version
          }
        }
      }
      env {
        name = "KEY_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["key_secret"].secret_id
            version = google_secret_manager_secret_version.key_secret.version
          }
        }
      }
      dynamic "env" {
        for_each = local.mail_env
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.mail_secret_env
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.this[env.value].secret_id
              version = "latest"
            }
          }
        }
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }
    }
  }

  lifecycle {
    # scripts/deploy.sh sets the image with gcloud.
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_project_iam_member.cloudsql_client,
    google_secret_manager_secret_iam_member.access,
    google_secret_manager_secret_version.db_app_password,
    google_secret_manager_secret_version.session_secret,
    google_secret_manager_secret_version.key_secret,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.server.name
  location = google_cloud_run_v2_service.server.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_domain_mapping" "site" {
  count = var.domain != "" ? 1 : 0

  name     = var.domain
  location = var.region

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.server.name
  }
}
