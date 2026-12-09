output "url" {
  description = "Address of the site."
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

output "dns_records" {
  description = "DNS records to add at the domain's registrar; empty without a domain."
  value = var.domain == "" ? [] : [
    for r in google_cloud_run_domain_mapping.site[0].status[0].resource_records : {
      name   = r.name
      type   = r.type
      rrdata = r.rrdata
    }
  ]
}
