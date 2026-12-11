mock_provider "google" {}

mock_provider "google" {
  alias = "billing"
}

mock_provider "google-beta" {}

mock_provider "random" {}

# The service account member strings are computed by Google; give them their
# real shape so the IAM bindings can be checked at plan time.
# Secret versions are numbered by Google; the containers pin the one Terraform wrote.
override_resource {
  target          = google_secret_manager_secret_version.db_admin_password
  override_during = plan
  values = {
    version = "1"
  }
}

override_resource {
  target          = google_secret_manager_secret_version.db_app_password
  override_during = plan
  values = {
    version = "1"
  }
}

override_resource {
  target          = google_secret_manager_secret_version.session_secret
  override_during = plan
  values = {
    version = "1"
  }
}

override_resource {
  target          = google_secret_manager_secret_version.key_secret
  override_during = plan
  values = {
    version = "1"
  }
}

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

override_resource {
  target          = google_service_account.scheduler
  override_during = plan
  values = {
    email  = "skillcheck-scheduler@test-project.iam.gserviceaccount.com"
    member = "serviceAccount:skillcheck-scheduler@test-project.iam.gserviceaccount.com"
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

# The check id feeds the uptime alert's filter.
override_resource {
  target          = google_monitoring_uptime_check_config.app
  override_during = plan
  values = {
    uptime_check_id = "vettora-health-test"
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
    ]) == tolist(["DB_PASSWORD", "KEY_SECRET", "SESSION_SECRET", "SMTP_URL"])
    error_message = "The server must receive exactly DB_PASSWORD, KEY_SECRET, SESSION_SECRET and SMTP_URL as secrets."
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

run "no_landing_site_without_a_site_domain" {
  command = plan

  assert {
    condition = (
      length(google_firebase_project.this) == 0 &&
      length(google_firebase_hosting_site.site) == 0 &&
      length(google_firebase_hosting_custom_domain.site) == 0 &&
      length(google_firebase_hosting_custom_domain.www) == 0
    )
    error_message = "Without a site domain there must be no Firebase project, site or custom domain."
  }

  assert {
    condition     = !contains(keys(google_project_service.this), "firebasehosting.googleapis.com")
    error_message = "The Firebase APIs must not be enabled without a site domain."
  }

  assert {
    condition     = output.site_id == "" && output.site_url == "" && output.site_default_url == "" && length(output.site_dns_records) == 0
    error_message = "The site outputs must be empty without a site domain."
  }
}

run "landing_site_on_firebase_hosting_when_a_site_domain_is_set" {
  command = plan

  variables {
    domain      = "app.example.test"
    site_domain = "example.test"
  }

  assert {
    condition = alltrue([
      for s in ["firebase.googleapis.com", "firebasehosting.googleapis.com"] : contains(keys(google_project_service.this), s)
    ])
    error_message = "The Firebase and Firebase Hosting APIs must be enabled for the site."
  }

  assert {
    condition     = length(google_firebase_project.this) == 1 && google_firebase_project.this[0].project == "test-project"
    error_message = "Firebase must be added to the project."
  }

  assert {
    condition     = can(regex("^skillcheck-[^.]+$", google_firebase_hosting_site.site[0].site_id))
    error_message = "The Hosting site must be named skillcheck-<project number>."
  }

  assert {
    condition     = google_firebase_hosting_custom_domain.site[0].custom_domain == "example.test"
    error_message = "The custom domain must be the site domain."
  }

  assert {
    condition     = google_firebase_hosting_custom_domain.site[0].wait_dns_verification == false
    error_message = "Apply must not wait for the DNS records."
  }

  assert {
    condition     = output.site_url == "https://example.test" && output.site_id == google_firebase_hosting_site.site[0].site_id
    error_message = "The site outputs must name the site and its address."
  }

  assert {
    condition     = output.url == "https://app.example.test" && length(google_cloud_run_domain_mapping.site) == 1
    error_message = "The app keeps its own domain on Cloud Run."
  }

  assert {
    condition = (
      length(google_firebase_hosting_custom_domain.www) == 1 &&
      google_firebase_hosting_custom_domain.www[0].custom_domain == "www.example.test" &&
      google_firebase_hosting_custom_domain.www[0].redirect_target == "example.test"
    )
    error_message = "www.<site domain> must redirect to the site domain."
  }
}

run "no_www_redirect_when_switched_off" {
  command = plan

  variables {
    site_domain       = "example.test"
    site_www_redirect = false
  }

  assert {
    condition     = length(google_firebase_hosting_custom_domain.www) == 0 && length(google_firebase_hosting_custom_domain.site) == 1
    error_message = "With site_www_redirect off only the site domain is added."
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

run "sweep_job_runs_hourly_as_the_scheduler" {
  command = plan

  assert {
    condition     = google_cloud_scheduler_job.sweep.schedule == "0 * * * *" && google_cloud_scheduler_job.sweep.time_zone == "Etc/UTC"
    error_message = "The sweep must be started at the top of every hour, UTC."
  }

  assert {
    condition     = google_cloud_scheduler_job.sweep.region == "europe-west1"
    error_message = "The scheduler job must run in the app's region."
  }

  assert {
    condition = (
      google_cloud_scheduler_job.sweep.http_target[0].http_method == "POST" &&
      google_cloud_scheduler_job.sweep.http_target[0].uri == "https://run.googleapis.com/v2/projects/test-project/locations/europe-west1/jobs/skillcheck-sweep:run"
    )
    error_message = "The scheduler must POST to the Cloud Run Jobs API's run method of the sweep job."
  }

  assert {
    condition     = google_cloud_scheduler_job.sweep.http_target[0].oauth_token[0].service_account_email == "skillcheck-scheduler@test-project.iam.gserviceaccount.com"
    error_message = "The scheduler must call the API as its own service account."
  }

  assert {
    condition = (
      google_cloud_run_v2_job.sweep.name == "skillcheck-sweep" &&
      google_cloud_run_v2_job.sweep.template[0].template[0].service_account == "skillcheck-run@test-project.iam.gserviceaccount.com" &&
      google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].command == tolist(["node", "dist/sweep.js"]) &&
      google_cloud_run_v2_job.sweep.template[0].template[0].max_retries == 1 &&
      google_cloud_run_v2_job.sweep.template[0].template[0].timeout == "900s"
    )
    error_message = "The sweep job must run node dist/sweep.js as the server account, retried once, within 15 minutes."
  }

  assert {
    condition     = contains(keys(google_project_service.this), "cloudscheduler.googleapis.com")
    error_message = "The Cloud Scheduler API must be enabled."
  }

  assert {
    condition     = output.sweep_job == "skillcheck-sweep"
    error_message = "The sweep_job output must name the sweep job."
  }
}

run "scheduler_may_only_run_the_sweep_job" {
  command = plan

  assert {
    condition = (
      google_cloud_run_v2_job_iam_member.sweep_invoker.name == "skillcheck-sweep" &&
      google_cloud_run_v2_job_iam_member.sweep_invoker.role == "roles/run.invoker" &&
      google_cloud_run_v2_job_iam_member.sweep_invoker.member == "serviceAccount:skillcheck-scheduler@test-project.iam.gserviceaccount.com"
    )
    error_message = "The scheduler account must be run.invoker on the sweep job."
  }

  assert {
    condition = length([
      for b in google_project_iam_member.cloudsql_client : b
      if b.member == "serviceAccount:skillcheck-scheduler@test-project.iam.gserviceaccount.com"
    ]) == 0
    error_message = "The scheduler account must not get any project role."
  }

  assert {
    condition = length([
      for b in google_secret_manager_secret_iam_member.access : b
      if b.member == "serviceAccount:skillcheck-scheduler@test-project.iam.gserviceaccount.com"
    ]) == 0
    error_message = "The scheduler account must not read any secret."
  }
}

run "sweep_job_reads_only_server_secrets" {
  command = plan

  assert {
    condition = sort([
      for e in google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].env : e.name if length(e.value_source) > 0
    ]) == tolist(["DB_PASSWORD", "KEY_SECRET", "SESSION_SECRET", "SMTP_URL"])
    error_message = "The sweep job must receive exactly the server's secrets: DB_PASSWORD, KEY_SECRET, SESSION_SECRET and SMTP_URL."
  }

  assert {
    condition = alltrue([
      for e in google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].env : e.value == null && length(e.value_source) == 1
      if can(regex("PASSWORD|SECRET|SMTP_URL", e.name))
    ])
    error_message = "The sweep job's secrets must come from Secret Manager, never as plain values."
  }

  assert {
    condition = sort([
      for e in google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].env : e.name if length(e.value_source) == 0
    ]) == tolist(["APP_URL", "DB_HOST", "DB_NAME", "DB_USER", "MAIL_FROM"])
    error_message = "The sweep job must get the server's plain settings without WEB_DIST, TRUST_PROXY and PLATFORM_ADMIN_EMAILS."
  }

  assert {
    condition = one([
      for e in google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].env : e.value if e.name == "DB_USER"
    ]) == "skillcheck_app"
    error_message = "The sweep job must use the app's database user, so row-level security applies."
  }
}

run "uptime_check_targets_the_health_endpoint" {
  command = plan

  variables {
    domain = "app.example.test"
  }

  assert {
    condition = (
      google_monitoring_uptime_check_config.app.monitored_resource[0].type == "uptime_url" &&
      google_monitoring_uptime_check_config.app.monitored_resource[0].labels.host == "app.example.test"
    )
    error_message = "The uptime check must target the app's host."
  }

  assert {
    condition = (
      google_monitoring_uptime_check_config.app.http_check[0].path == "/api/health" &&
      google_monitoring_uptime_check_config.app.http_check[0].request_method == "GET" &&
      google_monitoring_uptime_check_config.app.http_check[0].use_ssl == true &&
      google_monitoring_uptime_check_config.app.http_check[0].port == 443 &&
      google_monitoring_uptime_check_config.app.http_check[0].accepted_response_status_codes[0].status_value == 200
    )
    error_message = "The uptime check must GET https://<host>/api/health and expect 200."
  }

  assert {
    condition     = google_monitoring_uptime_check_config.app.period == "300s"
    error_message = "The uptime check must run every 5 minutes."
  }

  assert {
    condition = (
      google_monitoring_alert_policy.uptime.conditions[0].condition_threshold[0].duration == "600s" &&
      strcontains(google_monitoring_alert_policy.uptime.conditions[0].condition_threshold[0].filter, "monitoring.googleapis.com/uptime_check/check_passed")
    )
    error_message = "The uptime alert must fire when the check fails for 10 minutes."
  }

  assert {
    condition = alltrue([
      for s in ["monitoring.googleapis.com", "logging.googleapis.com", "clouderrorreporting.googleapis.com"] : contains(keys(google_project_service.this), s)
    ])
    error_message = "The Monitoring, Logging and Error Reporting APIs must be enabled."
  }
}

run "uptime_check_uses_the_run_app_host_without_a_domain" {
  command = plan

  assert {
    condition     = can(regex("^skillcheck-[^.]+\\.europe-west1\\.run\\.app$", google_monitoring_uptime_check_config.app.monitored_resource[0].labels.host))
    error_message = "Without a domain the uptime check must target the run.app host."
  }
}

run "alerts_go_to_the_alert_email_when_set" {
  command = plan

  variables {
    alert_email = "alerts@example.test"
  }

  override_resource {
    target          = google_monitoring_notification_channel.email
    override_during = plan
    values = {
      id = "projects/test-project/notificationChannels/123"
    }
  }

  assert {
    condition = (
      length(google_monitoring_notification_channel.email) == 1 &&
      google_monitoring_notification_channel.email[0].type == "email" &&
      google_monitoring_notification_channel.email[0].labels.email_address == "alerts@example.test"
    )
    error_message = "An alert email must get exactly one email notification channel."
  }

  assert {
    condition = (
      google_monitoring_alert_policy.uptime.notification_channels == tolist(["projects/test-project/notificationChannels/123"]) &&
      google_monitoring_alert_policy.errors.notification_channels == tolist(["projects/test-project/notificationChannels/123"])
    )
    error_message = "Both alert policies must notify the email channel."
  }
}

run "no_notification_channel_without_an_alert_email" {
  command = plan

  assert {
    condition     = length(google_monitoring_notification_channel.email) == 0
    error_message = "Without an alert email there must be no notification channel."
  }

  assert {
    condition = (
      length(coalesce(google_monitoring_alert_policy.uptime.notification_channels, [])) == 0 &&
      length(coalesce(google_monitoring_alert_policy.errors.notification_channels, [])) == 0
    )
    error_message = "Without an alert email the alert policies must have no channel."
  }
}

run "error_alert_covers_the_server_and_the_sweep_job" {
  command = plan

  assert {
    condition = alltrue([
      for s in [
        "severity>=ERROR",
        "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"skillcheck\"",
        "resource.type=\"cloud_run_job\" AND resource.labels.job_name=\"skillcheck-sweep\"",
      ] : strcontains(google_monitoring_alert_policy.errors.conditions[0].condition_matched_log[0].filter, s)
    ])
    error_message = "The error alert must match severity>=ERROR logs of the skillcheck service and the skillcheck-sweep job."
  }

  assert {
    condition     = google_monitoring_alert_policy.errors.alert_strategy[0].notification_rate_limit[0].period == "300s"
    error_message = "The error alert must notify at most once every 5 minutes."
  }
}

run "request_logs_with_link_tokens_are_not_kept" {
  command = plan

  assert {
    condition = alltrue([
      for s in [
        "log_id(\"run.googleapis.com/requests\")",
        "resource.type=\"cloud_run_revision\"",
        "resource.labels.service_name=\"skillcheck\"",
        "resource.labels.service_name=\"skillcheck-restore\"",
      ] : strcontains(google_logging_project_exclusion.request_urls.filter, s)
    ])
    error_message = "Cloud Run's request logs of the server and the restore copy must be excluded: their URLs carry link tokens."
  }

  assert {
    condition     = !strcontains(google_logging_project_exclusion.request_urls.filter, "skillcheck-sweep")
    error_message = "The exclusion must not hide the sweep job's logs."
  }
}

run "email_through_smtp_by_default" {
  command = plan

  assert {
    condition = length([
      for e in concat(
        tolist(google_cloud_run_v2_service.server.template[0].containers[0].env),
        tolist(google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].env),
      ) : e if startswith(e.name, "MS_")
    ]) == 0
    error_message = "Without the Microsoft Graph variables the server and the sweep job must get no MS_* setting."
  }

  assert {
    condition = (
      length([
        for b in google_secret_manager_secret_iam_member.access : b
        if b.secret_id == "skillcheck-smtp-url" && b.member == "serviceAccount:skillcheck-run@test-project.iam.gserviceaccount.com"
      ]) == 1 &&
      length([
        for b in google_secret_manager_secret_iam_member.access : b if b.secret_id == "skillcheck-ms-client-secret"
      ]) == 0
    )
    error_message = "With SMTP the server account must read the SMTP URL and nobody the Graph client secret."
  }

  assert {
    condition     = google_secret_manager_secret.this["ms_client_secret"].secret_id == "skillcheck-ms-client-secret"
    error_message = "The Graph client secret must exist even with SMTP, so it can be filled in before switching."
  }
}

run "email_through_microsoft_graph" {
  command = plan

  variables {
    ms_tenant_id = "00000000-0000-0000-0000-000000000001"
    ms_client_id = "00000000-0000-0000-0000-000000000002"
  }

  assert {
    condition = alltrue([
      for env in [
        google_cloud_run_v2_service.server.template[0].containers[0].env,
        google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].env,
      ] :
      sort([for e in env : e.name if length(e.value_source) > 0]) == tolist(["DB_PASSWORD", "KEY_SECRET", "MS_CLIENT_SECRET", "SESSION_SECRET"]) &&
      one([for e in env : e.value if e.name == "MS_TENANT_ID"]) == "00000000-0000-0000-0000-000000000001" &&
      one([for e in env : e.value if e.name == "MS_CLIENT_ID"]) == "00000000-0000-0000-0000-000000000002"
    ])
    error_message = "With Graph the server and the sweep job must get MS_TENANT_ID and MS_CLIENT_ID as values and MS_CLIENT_SECRET, not SMTP_URL, as a secret."
  }

  assert {
    condition = alltrue([
      for env in [
        google_cloud_run_v2_service.server.template[0].containers[0].env,
        google_cloud_run_v2_job.sweep.template[0].template[0].containers[0].env,
      ] :
      one([
        for e in env : e.value_source[0].secret_key_ref[0].secret if e.name == "MS_CLIENT_SECRET"
      ]) == "skillcheck-ms-client-secret"
    ])
    error_message = "The server and the sweep job must both get MS_CLIENT_SECRET from skillcheck-ms-client-secret."
  }

  assert {
    condition = (
      length([
        for b in google_secret_manager_secret_iam_member.access : b
        if b.secret_id == "skillcheck-ms-client-secret" && b.member == "serviceAccount:skillcheck-run@test-project.iam.gserviceaccount.com"
      ]) == 1 &&
      length([
        for b in google_secret_manager_secret_iam_member.access : b if b.secret_id == "skillcheck-smtp-url"
      ]) == 0 &&
      length([
        for b in google_secret_manager_secret_iam_member.access : b
        if b.secret_id == "skillcheck-ms-client-secret" && b.member != "serviceAccount:skillcheck-run@test-project.iam.gserviceaccount.com"
      ]) == 0
    )
    error_message = "With Graph only the server account may read the Graph client secret, and nobody the SMTP URL."
  }
}

run "microsoft_graph_needs_both_ids" {
  command = plan

  variables {
    ms_tenant_id = "00000000-0000-0000-0000-000000000001"
  }

  expect_failures = [var.ms_client_id]
}
