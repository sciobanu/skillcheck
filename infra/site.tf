# The public landing page: a static site on Firebase Hosting at var.site_domain,
# apart from the app on Cloud Run (var.domain). Nothing here exists while
# site_domain is empty. scripts/deploy.sh uploads the built site
# (apps/web/dist-site) to the site with the Firebase Hosting API.

locals {
  site_enabled = var.site_domain != ""

  # Firebase Hosting site IDs are global across all projects. The project's
  # default site is named after the project ID, so this one is named after the
  # project number, like the Cloud Run address: skillcheck-<number>.web.app.
  site_id = "skillcheck-${data.google_project.this.number}"
}

resource "google_firebase_project" "this" {
  count    = local.site_enabled ? 1 : 0
  provider = google-beta

  project = var.project_id

  depends_on = [google_project_service.this]
}

resource "google_firebase_hosting_site" "site" {
  count    = local.site_enabled ? 1 : 0
  provider = google-beta

  project = var.project_id
  site_id = local.site_id

  depends_on = [google_firebase_project.this]
}

resource "google_firebase_hosting_custom_domain" "site" {
  count    = local.site_enabled ? 1 : 0
  provider = google-beta

  project       = var.project_id
  site_id       = google_firebase_hosting_site.site[0].site_id
  custom_domain = var.site_domain

  # Apply does not wait for the DNS records; Firebase checks them on its own
  # and issues the certificate once they are in place.
  wait_dns_verification = false
}

# www.<site domain> answers with a permanent redirect to the site domain, so
# both addresses work over HTTPS with Firebase's certificate.
resource "google_firebase_hosting_custom_domain" "www" {
  count    = local.site_enabled && var.site_www_redirect ? 1 : 0
  provider = google-beta

  project         = var.project_id
  site_id         = google_firebase_hosting_site.site[0].site_id
  custom_domain   = "www.${var.site_domain}"
  redirect_target = var.site_domain

  wait_dns_verification = false

  depends_on = [google_firebase_hosting_custom_domain.site]
}
