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

# Signs candidate and invitation links and encrypts authenticator secrets, apart from the session (cookie) secret.
resource "random_password" "key" {
  length = 64
}

locals {
  secret_ids = {
    db_admin_password = "skillcheck-db-admin-password"
    db_app_password   = "skillcheck-db-app-password"
    session_secret    = "skillcheck-session-secret"
    key_secret        = "skillcheck-key-secret"
    smtp_url          = "skillcheck-smtp-url"
    ms_client_secret  = "skillcheck-ms-client-secret"
  }

  # Email goes through Microsoft Graph when its app registration is given, otherwise through SMTP.
  use_graph = var.ms_tenant_id != ""

  # The server and the sweep job get only the settings of the email route in use:
  # a secret reference without a version would stop them from starting.
  mail_env = local.use_graph ? {
    MS_TENANT_ID = var.ms_tenant_id
    MS_CLIENT_ID = var.ms_client_id
  } : {}
  mail_secret_env = local.use_graph ? { MS_CLIENT_SECRET = "ms_client_secret" } : { SMTP_URL = "smtp_url" }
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

resource "google_secret_manager_secret_version" "key_secret" {
  secret      = google_secret_manager_secret.this["key_secret"].id
  secret_data = random_password.key.result
}

# skillcheck-smtp-url and skillcheck-ms-client-secret get no version here: the
# owner adds the one in use with gcloud secrets versions add, so the value never
# enters the Terraform state.
