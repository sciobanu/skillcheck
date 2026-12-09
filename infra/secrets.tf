resource "random_password" "db_admin" {
  length  = 32
  special = false
}

resource "random_password" "db_app" {
  length  = 32
  special = false
}

resource "random_password" "session" {
  length = 64
}

locals {
  secret_ids = {
    db_admin_password = "skillcheck-db-admin-password"
    db_app_password   = "skillcheck-db-app-password"
    session_secret    = "skillcheck-session-secret"
    smtp_url          = "skillcheck-smtp-url"
  }
}

resource "google_secret_manager_secret" "this" {
  for_each = local.secret_ids

  secret_id = each.value

  # Kept in the chosen region rather than replicated worldwide.
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.this]
}

resource "google_secret_manager_secret_version" "db_admin_password" {
  secret      = google_secret_manager_secret.this["db_admin_password"].id
  secret_data = random_password.db_admin.result
}

resource "google_secret_manager_secret_version" "db_app_password" {
  secret      = google_secret_manager_secret.this["db_app_password"].id
  secret_data = random_password.db_app.result
}

resource "google_secret_manager_secret_version" "session_secret" {
  secret      = google_secret_manager_secret.this["session_secret"].id
  secret_data = random_password.session.result
}

# skillcheck-smtp-url gets no version here: the owner adds it with
# gcloud secrets versions add, so the value never enters the Terraform state.
