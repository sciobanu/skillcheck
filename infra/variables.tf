variable "project_id" {
  description = "Google Cloud project ID."
  type        = string
}

variable "billing_account" {
  description = "Billing account ID of the project, for the budget."
  type        = string
}

variable "mail_from" {
  description = "Sender of the emails, e.g. \"Vettora <no-reply@example.com>\"; the address must be verified with the email provider."
  type        = string
}

variable "platform_admin_emails" {
  description = "Comma-separated emails of the platform admins (Vettora operators); each must also be verified in the app. Empty means none."
  type        = string
  default     = ""
}

variable "region" {
  description = "Region of the server, the database and the image repository."
  type        = string
  default     = "europe-west1"
}

variable "domain" {
  description = "Custom domain of the app (Cloud Run), e.g. app.example.com; empty to use the run.app address."
  type        = string
  default     = ""
}

variable "site_domain" {
  description = "Domain of the public landing page on Firebase Hosting, e.g. example.com; empty for no landing site."
  type        = string
  default     = ""
}

variable "site_www_redirect" {
  description = "Also serve www.<site_domain> as a permanent redirect to site_domain."
  type        = bool
  default     = true
}

variable "budget_amount" {
  description = "Monthly budget, in the billing account's currency."
  type        = number
  default     = 30
}

variable "min_instances" {
  description = "Server instances kept running when idle."
  type        = number
  default     = 0
}

variable "alert_email" {
  description = "Email address that receives the alerts (errors, job failures, uptime); empty for no notifications."
  type        = string
  default     = ""
}
