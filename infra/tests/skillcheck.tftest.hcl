mock_provider "google" {}

mock_provider "google" {
  alias = "billing"
}

mock_provider "random" {}

# The service account member strings are computed by Google; give them their
# real shape so the IAM bindings can be checked at plan time.
override_resource {
  target          = google_service_account.run
  override_during = plan
  values = {
    email  = "skillcheck-run@test-project.iam.gserviceaccount.com"
    member = "serviceAccount:skillcheck-run@test-project.iam.gserviceaccount.com"
  }
}

override_resource {
  target          = google_service_account.migrate
  override_during = plan
  values = {
    email  = "skillcheck-migrate@test-project.iam.gserviceaccount.com"
    member = "serviceAccount:skillcheck-migrate@test-project.iam.gserviceaccount.com"
  }
}

# The connection name feeds DB_HOST; a set with an unknown element cannot be
# inspected at plan time.
override_resource {
  target          = google_sql_database_instance.main
  override_during = plan
  values = {
    connection_name = "test-project:europe-west1:skillcheck"
  }
}

variables {
  project_id      = "test-project"
  billing_account = "000000-000000-000000"
  mail_from       = "SkillCheck <no-reply@example.com>"
}

run "database_is_protected_and_backed_up" {
  command = plan

  assert {
    condition     = google_sql_database_instance.main.database_version == "POSTGRES_16"
    error_message = "The database must be PostgreSQL 16."
  }

  assert {
    condition     = google_sql_database_instance.main.deletion_protection == true
    error_message = "Terraform deletion protection must be on."
  }

  assert {
    condition     = google_sql_database_instance.main.settings[0].deletion_protection_enabled == true
    error_message = "Deletion protection must be on for the instance itself."
  }

  assert {
    condition     = google_sql_database_instance.main.settings[0].backup_configuration[0].enabled == true
    error_message = "Backups must be enabled."
  }

  assert {
    condition     = google_sql_database_instance.main.settings[0].backup_configuration[0].backup_retention_settings[0].retained_backups == 30
    error_message = "30 backups must be retained."
  }

  assert {
    condition     = google_sql_database_instance.main.settings[0].backup_configuration[0].point_in_time_recovery_enabled == true
    error_message = "Point-in-time recovery must be on."
  }

  assert {
    condition     = google_sql_database_instance.main.settings[0].ip_configuration[0].ssl_mode == "ENCRYPTED_ONLY"
    error_message = "Only encrypted connections may be accepted."
  }

  assert {
    condition     = length(google_sql_database_instance.main.settings[0].ip_configuration[0].authorized_networks) == 0
    error_message = "No network may be authorized to connect directly."
  }
}

run "server_is_limited_to_one_instance" {
  command = plan

  assert {
    condition     = google_cloud_run_v2_service.server.template[0].scaling[0].max_instance_count == 1
    error_message = "The server must run at most one instance."
  }

  assert {
    condition     = can(regex("^https://skillcheck-[^.]+\\.europe-west1\\.run\\.app$", output.url))
    error_message = "Without a domain the site URL must be the run.app address."
  }

  assert {
    condition     = length(google_cloud_run_domain_mapping.site) == 0
    error_message = "No domain mapping without a domain."
  }
}

run "secrets_reach_containers_only_as_secret_references" {
  command = plan

  assert {
    condition = alltrue([
      for e in concat(
        tolist(google_cloud_run_v2_service.server.template[0].containers[0].env),
        tolist(google_cloud_run_v2_job.migrate.template[0].template[0].containers[0].env),
      ) : e.value == null && length(e.value_source) == 1
      if can(regex("PASSWORD|SECRET|SMTP_URL", e.name))
    ])
    error_message = "Passwords, secrets and the SMTP URL must come from Secret Manager, never as plain values."
  }

  assert {
    condition = sort([
      for e in google_cloud_run_v2_service.server.template[0].containers[0].env : e.name if length(e.value_source) > 0
    ]) == tolist(["DB_PASSWORD", "SESSION_SECRET", "SMTP_URL"])
    error_message = "The server must receive exactly DB_PASSWORD, SESSION_SECRET and SMTP_URL as secrets."
  }
}

run "admin_password_only_in_the_migration_job" {
  command = plan

  assert {
    condition = contains([
      for e in google_cloud_run_v2_job.migrate.template[0].template[0].containers[0].env : e.name if length(e.value_source) > 0
    ], "DB_ADMIN_PASSWORD")
    error_message = "The migration job must receive the admin password as a secret."
  }

  assert {
    condition = length([
      for e in google_cloud_run_v2_service.server.template[0].containers[0].env : e if startswith(e.name, "DB_ADMIN_")
    ]) == 0
    error_message = "The server must not receive any admin database credential."
  }
}

run "server_account_cannot_read_the_admin_password" {
  command = plan

  assert {
    condition = length([
      for b in google_secret_manager_secret_iam_member.access : b
      if b.secret_id == "skillcheck-db-admin-password" && b.member == "serviceAccount:skillcheck-run@test-project.iam.gserviceaccount.com"
    ]) == 0
    error_message = "The server account must not be able to read the admin password."
  }

  assert {
    condition = length([
      for b in google_secret_manager_secret_iam_member.access : b
      if b.secret_id == "skillcheck-db-admin-password" && b.member == "serviceAccount:skillcheck-migrate@test-project.iam.gserviceaccount.com"
    ]) == 1
    error_message = "The migration account must be able to read the admin password."
  }
}

run "platform_admins_reach_the_server" {
  command = plan

  variables {
    platform_admin_emails = "ops@example.test"
  }

  assert {
    condition = one([
      for e in google_cloud_run_v2_service.server.template[0].containers[0].env : e.value if e.name == "PLATFORM_ADMIN_EMAILS"
    ]) == "ops@example.test"
    error_message = "PLATFORM_ADMIN_EMAILS must carry the platform_admin_emails variable."
  }
}

run "app_url_uses_the_domain_when_set" {
  command = plan

  variables {
    domain = "skillcheck.example.com"
  }

  assert {
    condition = one([
      for e in google_cloud_run_v2_service.server.template[0].containers[0].env : e.value if e.name == "APP_URL"
    ]) == "https://skillcheck.example.com"
    error_message = "APP_URL must use the domain when one is set."
  }

  assert {
    condition     = output.url == "https://skillcheck.example.com"
    error_message = "The site URL output must use the domain."
  }

  assert {
    condition     = length(google_cloud_run_domain_mapping.site) == 1
    error_message = "A domain must get exactly one domain mapping."
  }
}

run "monthly_budget_exists" {
  command = plan

  assert {
    condition     = google_billing_budget.monthly.amount[0].specified_amount[0].units == "30"
    error_message = "The default budget must be 30 a month."
  }

  assert {
    condition     = sort([for r in google_billing_budget.monthly.threshold_rules : tostring(r.threshold_percent)]) == tolist(["0.5", "0.9", "1"])
    error_message = "The budget must alert at 50%, 90% and 100%."
  }
}

run "project_apis_include_resource_manager" {
  command = plan

  assert {
    condition     = contains(keys(google_project_service.this), "cloudresourcemanager.googleapis.com")
    error_message = "The Cloud Resource Manager API must be enabled (data.google_project needs it)."
  }
}

run "admin_user_is_the_built_in_postgres" {
  command = plan

  assert {
    condition = one([
      for e in google_cloud_run_v2_job.migrate.template[0].template[0].containers[0].env : e.value if e.name == "DB_ADMIN_USER"
    ]) == "postgres"
    error_message = "The migration job must connect as the built-in postgres user."
  }
}

run "secrets_stay_in_the_region" {
  command = plan

  assert {
    condition = alltrue([
      for s in google_secret_manager_secret.this :
      length(s.replication[0].auto) == 0 && s.replication[0].user_managed[0].replicas[*].location == tolist(["europe-west1"])
    ])
    error_message = "Every secret must be stored only in the chosen region."
  }
}
