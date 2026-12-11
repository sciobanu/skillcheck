#!/usr/bin/env bash
# Deploys SkillCheck to Google Cloud: infrastructure, image, migrations, server,
# the hourly sweep job, and, with SKILLCHECK_SITE_DOMAIN, the landing page on Firebase Hosting.
# Needs bash, git, terraform, gcloud, docker and curl, and a signed-in gcloud
# (gcloud auth login, gcloud auth application-default login). The landing page
# also needs node 22 and pnpm.
#
# Required environment:
#   SKILLCHECK_PROJECT          Google Cloud project ID
#   SKILLCHECK_BILLING_ACCOUNT  billing account ID, e.g. 000000-000000-000000
#   SKILLCHECK_STATE_BUCKET     Cloud Storage bucket holding the Terraform state
#   SKILLCHECK_MAIL_FROM        sender of the emails, e.g. "SkillCheck <no-reply@example.com>"
# Optional:
#   SKILLCHECK_REGION           default europe-west1
#   SKILLCHECK_DOMAIN           custom domain of the app (Cloud Run), default none
#   SKILLCHECK_SITE_DOMAIN      domain of the landing page (Firebase Hosting),
#                               e.g. example.com; default none: no landing page
#   SKILLCHECK_PLATFORM_ADMINS  comma-separated emails of the platform admins
#                               (Vettora operators), default none
#   SKILLCHECK_ALERT_EMAIL      email address that receives the alerts (errors,
#                               job failures, uptime), default none: no notifications
#   SKILLCHECK_MS_TENANT_ID     with SKILLCHECK_MS_CLIENT_ID: send the emails
#   SKILLCHECK_MS_CLIENT_ID     through Microsoft Graph (Exchange Online) as the
#                               SKILLCHECK_MAIL_FROM mailbox, with this Entra app
#                               registration and the client secret in
#                               skillcheck-ms-client-secret, instead of SMTP
#   SKILLCHECK_AUTO_APPROVE=1   apply Terraform without asking for approval
#
# Usage: scripts/deploy.sh
set -euo pipefail

cd "$(dirname "$0")/.."

missing=""
for v in SKILLCHECK_PROJECT SKILLCHECK_BILLING_ACCOUNT SKILLCHECK_STATE_BUCKET SKILLCHECK_MAIL_FROM; do
  [ -n "${!v:-}" ] || missing="$missing $v"
done
if [ -n "$missing" ]; then
  echo "Missing environment variables:$missing" >&2
  exit 1
fi

if [ -n "${SKILLCHECK_MS_TENANT_ID:-}" ] && [ -z "${SKILLCHECK_MS_CLIENT_ID:-}" ]; then
  echo "SKILLCHECK_MS_TENANT_ID is set but SKILLCHECK_MS_CLIENT_ID is missing: set both to send through Microsoft Graph, or neither for SMTP." >&2
  exit 1
fi
if [ -z "${SKILLCHECK_MS_TENANT_ID:-}" ] && [ -n "${SKILLCHECK_MS_CLIENT_ID:-}" ]; then
  echo "SKILLCHECK_MS_CLIENT_ID is set but SKILLCHECK_MS_TENANT_ID is missing: set both to send through Microsoft Graph, or neither for SMTP." >&2
  exit 1
fi

PROJECT="$SKILLCHECK_PROJECT"
REGION="${SKILLCHECK_REGION:-europe-west1}"
DOMAIN="${SKILLCHECK_DOMAIN:-}"
SITE_DOMAIN="${SKILLCHECK_SITE_DOMAIN:-}"

if [ -n "$SITE_DOMAIN" ]; then
  for c in node pnpm; do
    command -v "$c" >/dev/null || { echo "SKILLCHECK_SITE_DOMAIN is set, so the landing page is built here: install $c first." >&2; exit 1; }
  done
fi

if [ -n "$(git status --porcelain)" ]; then
  echo "The working tree has uncommitted changes. Commit them first: the image is tagged with the commit." >&2
  exit 1
fi
TAG="$(git rev-parse --short HEAD)"

fail() { echo "FAIL: $*" >&2; exit 1; }

APPLY_ARGS=()
[ "${SKILLCHECK_AUTO_APPROVE:-}" != "1" ] || APPLY_ARGS+=(-auto-approve)

TF=(terraform -chdir=infra)
TF_VARS=(
  -var "project_id=$PROJECT"
  -var "billing_account=$SKILLCHECK_BILLING_ACCOUNT"
  -var "mail_from=$SKILLCHECK_MAIL_FROM"
  -var "platform_admin_emails=${SKILLCHECK_PLATFORM_ADMINS:-}"
  -var "alert_email=${SKILLCHECK_ALERT_EMAIL:-}"
  -var "region=$REGION"
  -var "domain=$DOMAIN"
  -var "site_domain=$SITE_DOMAIN"
  -var "ms_tenant_id=${SKILLCHECK_MS_TENANT_ID:-}"
  -var "ms_client_id=${SKILLCHECK_MS_CLIENT_ID:-}"
)

echo "==> Terraform init"
"${TF[@]}" init -input=false -backend-config="bucket=$SKILLCHECK_STATE_BUCKET"

# The server cannot be created until the email secret (the SMTP URL, or the
# Microsoft Graph client secret) has a value, so the APIs and the secrets come first.
echo "==> Terraform apply, part 1: project APIs and secrets"
"${TF[@]}" apply "${TF_VARS[@]}" ${APPLY_ARGS[@]+"${APPLY_ARGS[@]}"} \
  -target=google_project_service.this \
  -target=google_secret_manager_secret.this \
  -target=google_secret_manager_secret_version.db_admin_password \
  -target=google_secret_manager_secret_version.db_app_password \
  -target=google_secret_manager_secret_version.session_secret \
  -target=google_secret_manager_secret_version.key_secret

if [ -n "${SKILLCHECK_MS_TENANT_ID:-}" ]; then
  mail_secret=skillcheck-ms-client-secret
else
  mail_secret=skillcheck-smtp-url
fi

# Right after the APIs are enabled, Secret Manager can take a moment to answer.
mail_version=""
listed=0
for _ in 1 2 3 4 5 6; do
  if mail_version="$(gcloud secrets versions list "$mail_secret" --project "$PROJECT" \
    --filter=state:enabled --limit=1 --format='value(name)')"; then
    listed=1
    break
  fi
  sleep 10
done
[ "$listed" = 1 ] || fail "could not list the versions of $mail_secret; check that you are signed in (gcloud auth login) and that project $PROJECT exists, then run again"
if [ -z "$mail_version" ] && [ "$mail_secret" = skillcheck-ms-client-secret ]; then
  cat >&2 <<EOF

The secret skillcheck-ms-client-secret has no value yet. Add it in your own
terminal (it reads the value without showing it, so it stays out of the screen
and the shell history):

  bash -c 'read -rsp "Client secret: " u && printf %s "\$u" | gcloud secrets versions add skillcheck-ms-client-secret --project $PROJECT --data-file=-'

The value is the client secret's Value (not its Secret ID) from the app
registration's Certificates & secrets page in the Microsoft Entra admin center.

Then run scripts/deploy.sh again.
EOF
  exit 1
fi
if [ -z "$mail_version" ]; then
  cat >&2 <<EOF

The secret skillcheck-smtp-url has no value yet. Add it in your own terminal
(it reads the value without showing it, so it stays out of the screen and the
shell history):

  bash -c 'read -rsp "SMTP URL: " u && printf %s "\$u" | gcloud secrets versions add skillcheck-smtp-url --project $PROJECT --data-file=-'

The SMTP URL looks like  smtps://<user>:<password>@<host>:465  where every
special character in the user and the password (such as @ as %40) is
percent-encoded. Examples:
  Gmail (testing only):  smtps://you%40gmail.com:<16-letter app password, no spaces>@smtp.gmail.com:465
  Brevo or another provider: use the SMTP host, login and key from its dashboard.

Then run scripts/deploy.sh again.
EOF
  exit 1
fi

echo "==> Terraform apply, part 2: everything else"
"${TF[@]}" apply "${TF_VARS[@]}" ${APPLY_ARGS[@]+"${APPLY_ARGS[@]}"}

repository="$("${TF[@]}" output -raw image_repository)"
service="$("${TF[@]}" output -raw service_name)"
job="$("${TF[@]}" output -raw migrate_job)"
sweep_job="$("${TF[@]}" output -raw sweep_job)"
url="$("${TF[@]}" output -raw url)"
IMAGE="$repository/skillcheck:$TAG"

echo "==> Building and pushing $IMAGE"
# A token login needs no docker-credential-gcloud helper on PATH.
gcloud auth print-access-token |
  docker login -u oauth2accesstoken --password-stdin "https://$REGION-docker.pkg.dev"
docker build --platform linux/amd64 --build-arg VITE_DATA_REGION="$REGION" -t "$IMAGE" .
docker push "$IMAGE"
# Deployed by digest: what runs is exactly the image just built, whatever later happens to the tag.
IMAGE="$(docker inspect --format '{{index .RepoDigests 0}}' "$IMAGE")"
case "$IMAGE" in
  "$repository/skillcheck@sha256:"*) echo "==> Deploying $IMAGE" ;;
  *) echo "Could not read the pushed image's digest." >&2; exit 1 ;;
esac

echo "==> Running the database migrations"
gcloud run jobs update "$job" --image "$IMAGE" --region "$REGION" --project "$PROJECT"
if ! gcloud run jobs execute "$job" --region "$REGION" --project "$PROJECT" --wait; then
  echo "Migration failed. The server was not changed and keeps serving its current version." >&2
  echo "Read the job's logs: gcloud logging read 'resource.type=cloud_run_job AND resource.labels.job_name=$job' --project $PROJECT --limit 50" >&2
  exit 1
fi

# After the migrations: the sweep's next hourly run uses the new schema.
echo "==> Updating the sweep job"
gcloud run jobs update "$sweep_job" --image "$IMAGE" --region "$REGION" --project "$PROJECT"

echo "==> Rolling out the server"
gcloud run deploy "$service" --image "$IMAGE" --region "$REGION" --project "$PROJECT"
# After a rollback with update-traffic --to-revisions, traffic stays pinned to
# the old revision; send it back to the one just deployed.
gcloud run services update-traffic "$service" --to-latest --region "$REGION" --project "$PROJECT"

# A failed landing page does not stop the rest: the DNS records and the
# health check still follow, and the deploy fails at the end.
deploy_site() {
  echo "==> Building the landing page (its links open $url)"
  pnpm install --frozen-lockfile &&
    VITE_APP_URL="$url" VITE_SITE_URL="https://$SITE_DOMAIN" VITE_DATA_REGION="$REGION" pnpm --filter @skillcheck/web build:site &&
    site_id="$("${TF[@]}" output -raw site_id)" &&
    echo "==> Uploading the landing page to Firebase Hosting site $site_id" &&
    # The token goes through a pipe: never on a command line or the screen.
    gcloud auth print-access-token |
    node scripts/deploy-site.mjs --site "$site_id" --project "$PROJECT" --dir apps/web/dist-site
}
site_failed=0
if [ -n "$SITE_DOMAIN" ] && ! deploy_site; then
  site_failed=1
  echo "FAIL: the landing page was not built or uploaded (see above); the app is deployed. Continuing with the DNS records and the health check." >&2
fi

# Before the health check: on the first deploy with a domain, the domain does
# not answer until these records exist.
if [ -n "$DOMAIN" ]; then
  echo
  echo "DNS records to add at the registrar for $DOMAIN (the certificate follows within about an hour):"
  "${TF[@]}" output dns_records
fi
if [ -n "$SITE_DOMAIN" ]; then
  echo
  echo "DNS records for $SITE_DOMAIN at the registrar: add the ones marked ADD, delete the ones marked REMOVE."
  echo "(Firebase lists them a few minutes after the domain is added. If the list is empty, show it later with"
  echo " terraform -chdir=infra apply -refresh-only <the same -var options>  and then  terraform -chdir=infra output site_dns_records)"
  "${TF[@]}" output site_dns_records
  echo "Until they are in place the landing page answers at $("${TF[@]}" output -raw site_default_url)"
fi

echo "==> Health check"
run_url="$(gcloud run services describe "$service" --region "$REGION" --project "$PROJECT" --format='value(status.url)')"
healthy=0
for _ in $(seq 1 12); do
  if curl -fsS "$run_url/api/health" >/dev/null; then healthy=1; break; fi
  sleep 5
done
[ "$healthy" = 1 ] || fail "GET $run_url/api/health did not answer 200"
[ "$site_failed" = 0 ] || fail "the app $TAG is deployed at $url, but the landing page was not; fix the error above and run scripts/deploy.sh again"

echo
echo "Deployed $TAG: $url"
[ -z "$SITE_DOMAIN" ] || echo "Landing page: https://$SITE_DOMAIN"
echo "Server logs: gcloud run services logs read $service --region $REGION --project $PROJECT"
echo "Migration logs: gcloud logging read 'resource.type=cloud_run_job AND resource.labels.job_name=$job' --project $PROJECT --limit 50"
echo "Sweep logs: gcloud logging read 'resource.type=cloud_run_job AND resource.labels.job_name=$sweep_job' --project $PROJECT --limit 50"
