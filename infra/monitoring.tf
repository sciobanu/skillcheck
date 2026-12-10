# Alerts by email through Cloud Monitoring: the app's health check failing, and
# errors logged by the server or the sweep job. Errors are also grouped by Cloud
# Error Reporting, which reads the server's own logs (no SDK, no secret).
# Cloud Run's request logs, whose URLs carry link tokens, are not kept.

locals {
  alert_channels = google_monitoring_notification_channel.email[*].id
}

resource "google_monitoring_notification_channel" "email" {
  count = var.alert_email != "" ? 1 : 0

  display_name = "Vettora alerts"
  type         = "email"
  labels = {
    email_address = var.alert_email
  }

  depends_on = [google_project_service.this]
}

resource "google_monitoring_uptime_check_config" "app" {
  display_name = "Vettora health"
  period       = "300s"
  timeout      = "10s"

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = trimprefix(local.app_url, "https://")
    }
  }

  http_check {
    request_method = "GET"
    path           = "/api/health"
    port           = 443
    use_ssl        = true
    validate_ssl   = true

    accepted_response_status_codes {
      status_value = 200
    }
  }

  depends_on = [google_project_service.this]
}

resource "google_monitoring_alert_policy" "uptime" {
  display_name          = "Vettora is down"
  combiner              = "OR"
  notification_channels = local.alert_channels

  conditions {
    display_name = "The health check fails for 10 minutes"

    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.label.check_id=\"${google_monitoring_uptime_check_config.app.uptime_check_id}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 1
      duration        = "600s"

      # Fires when more than one checker region sees a failure.
      aggregations {
        alignment_period     = "1200s"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        cross_series_reducer = "REDUCE_COUNT_FALSE"
        group_by_fields      = ["resource.label.host"]
      }

      trigger {
        count = 1
      }
    }
  }

  depends_on = [google_project_service.this]
}

resource "google_monitoring_alert_policy" "errors" {
  display_name          = "Vettora logged an error"
  combiner              = "OR"
  notification_channels = local.alert_channels

  # Matches the app's own error lines (Error Reporting format, including every
  # 500 answer), the sweep's failures and the job's failed executions.
  conditions {
    display_name = "An error in the server or the sweep job"

    condition_matched_log {
      filter = join(" ", [
        "severity>=ERROR AND (",
        "(resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${google_cloud_run_v2_service.server.name}\")",
        "OR (resource.type=\"cloud_run_job\" AND resource.labels.job_name=\"${google_cloud_run_v2_job.sweep.name}\")",
        ")",
      ])
    }
  }

  alert_strategy {
    notification_rate_limit {
      period = "300s"
    }
  }

  depends_on = [google_project_service.this]
}

# Cloud Run's own request log stores each full request URL, and the candidate
# links carry their token in it (/a/<token>, /api/take/<token>/..., ?token=).
# It is not kept for the server nor for the runbook's temporary restore copy
# (docs/operations/restore.md); the app logs every request itself, redacted.
resource "google_logging_project_exclusion" "request_urls" {
  name        = "skillcheck-request-urls"
  description = "Cloud Run request logs of the Vettora server: their URLs carry candidate link tokens."
  filter = join(" ", [
    "log_id(\"run.googleapis.com/requests\") AND resource.type=\"cloud_run_revision\" AND",
    "(resource.labels.service_name=\"${google_cloud_run_v2_service.server.name}\" OR resource.labels.service_name=\"skillcheck-restore\")",
  ])

  depends_on = [google_project_service.this]
}
