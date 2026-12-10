data "google_project" "this" {
  project_id = var.project_id
}

locals {
  services = toset(concat([
    "run.googleapis.com",
    "sqladmin.googleapis.com",
    "secretmanager.googleapis.com",
    "artifactregistry.googleapis.com",
    "billingbudgets.googleapis.com",
    "iam.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "cloudscheduler.googleapis.com",
    "monitoring.googleapis.com",
    "logging.googleapis.com",
    "clouderrorreporting.googleapis.com",
    ], var.site_domain == "" ? [] : [
    "firebase.googleapis.com",
    "firebasehosting.googleapis.com",
  ]))

  app_url = var.domain != "" ? "https://${var.domain}" : "https://skillcheck-${data.google_project.this.number}.${var.region}.run.app"

  # Google's public sample image; scripts/deploy.sh replaces it with the real one.
  placeholder_image = "us-docker.pkg.dev/cloudrun/container/hello"
}

resource "google_project_service" "this" {
  for_each = local.services

  service            = each.key
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "images" {
  repository_id = "skillcheck"
  location      = var.region
  format        = "DOCKER"

  cleanup_policy_dry_run = false

  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      tag_state = "ANY"
    }
  }

  # KEEP wins over DELETE: only versions beyond the 20 newest are removed.
  cleanup_policies {
    id     = "keep-20-newest"
    action = "KEEP"
    most_recent_versions {
      keep_count = 20
    }
  }

  depends_on = [google_project_service.this]
}
