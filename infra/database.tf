resource "google_sql_database_instance" "main" {
  name             = "skillcheck"
  region           = var.region
  database_version = "POSTGRES_16"

  deletion_protection = true

  settings {
    edition           = "ENTERPRISE"
    tier              = "db-f1-micro"
    availability_type = "ZONAL"
    disk_type         = "PD_SSD"
    disk_size         = 10
    disk_autoresize   = true

    deletion_protection_enabled = true

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true

      backup_retention_settings {
        retained_backups = 30
        retention_unit   = "COUNT"
      }
    }

    ip_configuration {
      ipv4_enabled = true
      ssl_mode     = "ENCRYPTED_ONLY"
    }
  }

  depends_on = [google_project_service.this]
}

resource "google_sql_database" "skillcheck" {
  name     = "skillcheck"
  instance = google_sql_database_instance.main.name
}

# The built-in admin user. The application role skillcheck_app is created by
# the migration job, not here.
resource "google_sql_user" "postgres" {
  name     = "postgres"
  instance = google_sql_database_instance.main.name
  password = random_password.db_admin.result
}
