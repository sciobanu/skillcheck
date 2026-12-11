resource "google_service_account" "run" {
  account_id   = "skillcheck-run"
  display_name = "SkillCheck server"

  depends_on = [google_project_service.this]
}

resource "google_service_account" "migrate" {
  account_id   = "skillcheck-migrate"
  display_name = "SkillCheck migrations"

  depends_on = [google_project_service.this]
}

# Starts the sweep job on schedule; its only grant is run.invoker on that job (jobs.tf).
resource "google_service_account" "scheduler" {
  account_id   = "skillcheck-scheduler"
  display_name = "SkillCheck sweep scheduler"

  depends_on = [google_project_service.this]
}

locals {
  service_account_members = {
    run     = google_service_account.run.member
    migrate = google_service_account.migrate.member
  }

  # Which account reads which secret; nothing else is granted.
  secret_readers = {
    run     = concat(["db_app_password", "session_secret", "key_secret"], values(local.mail_secret_env))
    migrate = ["db_admin_password", "db_app_password"]
  }

  secret_access = merge([
    for account, secrets in local.secret_readers : {
      for secret in secrets : "${account}-${secret}" => { account = account, secret = secret }
    }
  ]...)
}

resource "google_project_iam_member" "cloudsql_client" {
  for_each = local.service_account_members

  project = var.project_id
  role    = "roles/cloudsql.client"
  member  = each.value
}

resource "google_secret_manager_secret_iam_member" "access" {
  for_each = local.secret_access

  secret_id = google_secret_manager_secret.this[each.value.secret].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = local.service_account_members[each.value.account]
}
