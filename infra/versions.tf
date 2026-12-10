terraform {
  required_version = ">= 1.9"

  # The bucket is given at init time: terraform init -backend-config=bucket=...
  backend "gcs" {
    prefix = "skillcheck"
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "~> 8.12"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# The Billing Budgets API needs a quota project when called with user
# credentials; this provider bills those calls to the project itself.
provider "google" {
  alias                 = "billing"
  project               = var.project_id
  region                = var.region
  billing_project       = var.project_id
  user_project_override = true
}

# Firebase (the static site) is only in the beta provider; the Firebase APIs
# also need a quota project with user credentials, so this one bills its calls
# to the project like the billing provider above.
provider "google-beta" {
  project               = var.project_id
  region                = var.region
  billing_project       = var.project_id
  user_project_override = true
}
