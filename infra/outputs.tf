output "url" {
  description = "Address of the app."
  value       = local.app_url
}

output "region" {
  description = "Region of the server, the job and the image repository."
  value       = var.region
}

output "image_repository" {
  description = "Docker repository to push the image to."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"
}

output "service_name" {
  description = "Cloud Run service of the server."
  value       = google_cloud_run_v2_service.server.name
}

output "migrate_job" {
  description = "Cloud Run job that runs the database migrations."
  value       = google_cloud_run_v2_job.migrate.name
}

output "sweep_job" {
  description = "Cloud Run job that runs the hourly sweep."
  value       = google_cloud_run_v2_job.sweep.name
}

output "dns_records" {
  description = "DNS records to add at the app domain's registrar; empty without a domain."
  value = var.domain == "" ? [] : [
    for r in google_cloud_run_domain_mapping.site[0].status[0].resource_records : {
      name   = r.name
      type   = r.type
      rrdata = r.rrdata
    }
  ]
}

output "site_id" {
  description = "Firebase Hosting site of the landing page; empty without a site domain."
  value       = local.site_enabled ? google_firebase_hosting_site.site[0].site_id : ""
}

output "site_url" {
  description = "Address of the landing page; empty without a site domain."
  value       = local.site_enabled ? "https://${var.site_domain}" : ""
}

output "site_default_url" {
  description = "Firebase's own address of the landing page (*.web.app), which works before the DNS records do; empty without a site domain."
  value       = local.site_enabled ? google_firebase_hosting_site.site[0].default_url : ""
}

# Firebase works these out shortly after the domain is added; until then the
# list is empty and the next deploy (or terraform refresh) prints it.
output "site_dns_records" {
  description = "DNS records for the site domain (and www.<site domain> when redirected) at the registrar: ADD the missing ones, REMOVE the ones marked for removal; empty without a site domain."
  value = local.site_enabled ? flatten([
    for u in concat(
      google_firebase_hosting_custom_domain.site[0].required_dns_updates,
      flatten(google_firebase_hosting_custom_domain.www[*].required_dns_updates),
      ) : [
      for d in u.desired : [
        for r in d.records : {
          name   = r.domain_name
          type   = r.type
          rrdata = r.rdata
          action = r.required_action
        }
      ]
    ]
  ]) : []
}
