#!/usr/bin/env bash
# Checks the refusal paths of scripts/deploy.sh with fake gcloud, terraform,
# docker, curl, pnpm and node commands on PATH. Never touches Google Cloud.
# Usage: scripts/test-deploy.sh
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# A throwaway repository holding a copy of the script, so the dirty-tree
# check never looks at the real one.
REPO="$WORK/repo"
mkdir -p "$REPO/scripts" "$REPO/infra" "$WORK/bin"
cp "$SRC/scripts/deploy.sh" "$REPO/scripts/deploy.sh"
(
  cd "$REPO"
  git init -q
  git add -A
  git -c user.name=test -c user.email=test@example.test commit -q -m init
)

# Fakes: record every call; behaviour is switched by STUB_* variables.
cat > "$WORK/bin/gcloud" <<'STUB'
#!/usr/bin/env bash
echo "gcloud $*" >> "$STUB_LOG"
case "$*" in
  *"secrets versions list skillcheck-ms-client-secret"*) [ -n "${STUB_MS_EMPTY:-}" ] || echo 1 ;;
  *"secrets versions list"*) [ -n "${STUB_SMTP_EMPTY:-}" ] || echo 1 ;;
  *"run jobs execute"*) [ -z "${STUB_JOB_FAIL:-}" ] || exit 1 ;;
  *"auth print-access-token"*) echo STUB-SECRET-TOKEN ;;
  *"run services describe"*) echo https://skillcheck-abc123-ew.a.run.app ;;
esac
exit 0
STUB
cat > "$WORK/bin/terraform" <<'STUB'
#!/usr/bin/env bash
echo "terraform $*" >> "$STUB_LOG"
shift # -chdir=infra
if [ "$1" = output ]; then
  case "$3" in
    url) echo https://example.test ;;
    region) echo europe-west1 ;;
    image_repository) echo europe-west1-docker.pkg.dev/my-project/skillcheck ;;
    service_name) echo skillcheck ;;
    migrate_job) echo skillcheck-migrate ;;
    sweep_job) echo skillcheck-sweep ;;
    site_id) echo skillcheck-123 ;;
    site_default_url) echo https://skillcheck-123.web.app ;;
  esac
  [ "$2" != dns_records ] || echo 'STUB-DNS-RECORD CNAME ghs.googlehosted.com.'
  [ "$2" != site_dns_records ] || echo 'STUB-SITE-DNS-RECORD A 199.36.158.100 ADD'
fi
exit 0
STUB
# docker login: the password arrives on stdin; note only whether it was the
# token, never the token itself. Reading stdin before logging keeps the log in
# pipeline order: gcloud has logged its call by the time its output ends.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
[ "$1" != login ] || stdin="$(cat)"
echo "docker $*" >> "$STUB_LOG"
if [ "$1" = login ]; then
  [ "$stdin" = STUB-SECRET-TOKEN ] && echo "docker login got the token on stdin" >> "$STUB_LOG"
fi
exit 0
STUB
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
echo "curl $*" >> "$STUB_LOG"
[ -z "${STUB_CURL_FAIL:-}" ] || exit 22
exit 0
STUB
cat > "$WORK/bin/pnpm" <<'STUB'
#!/usr/bin/env bash
echo "pnpm $* VITE_APP_URL=${VITE_APP_URL:-} VITE_SITE_URL=${VITE_SITE_URL:-} VITE_DATA_REGION=${VITE_DATA_REGION:-}" >> "$STUB_LOG"
case "$*" in *build:site*) [ -z "${STUB_SITE_BUILD_FAIL:-}" ] || exit 1 ;; esac
exit 0
STUB
# node scripts/deploy-site.mjs: the token arrives on stdin, like docker login.
cat > "$WORK/bin/node" <<'STUB'
#!/usr/bin/env bash
stdin="$(cat)"
echo "node $*" >> "$STUB_LOG"
[ "$stdin" = STUB-SECRET-TOKEN ] && echo "node got the token on stdin" >> "$STUB_LOG"
[ -z "${STUB_NODE_FAIL:-}" ] || exit 1
exit 0
STUB
printf '#!/usr/bin/env bash\nexit 0\n' > "$WORK/bin/sleep"
chmod +x "$WORK"/bin/*

export STUB_LOG="$WORK/calls.log"
export OUT_LOG="$WORK/out.log"
FAILED=0

# run NAME EXPECTED_EXIT EXPECTED_TEXT [VAR=value ...]
run() {
  local name="$1" want="$2" text="$3"
  shift 3
  : > "$STUB_LOG"
  local out status=0
  out="$(env -i PATH="$WORK/bin:/usr/bin:/bin" HOME="$WORK" STUB_LOG="$STUB_LOG" \
    SKILLCHECK_PROJECT=my-project SKILLCHECK_BILLING_ACCOUNT=000000-000000-000000 \
    SKILLCHECK_STATE_BUCKET=my-state-bucket \
    SKILLCHECK_MAIL_FROM='SkillCheck <no-reply@example.com>' \
    "$@" "$REPO/scripts/deploy.sh" 2>&1)" || status=$?
  printf '%s\n' "$out" > "$OUT_LOG"
  if [ "$status" -ne "$want" ] || ! grep -qF -- "$text" <<<"$out"; then
    echo "FAIL: $name (exit $status, wanted $want and \"$text\")" >&2
    echo "$out" | sed 's/^/    /' >&2
    FAILED=1
  else
    echo "ok: $name"
  fi
}

check() { # check NAME COMMAND...
  local name="$1"
  shift
  if "$@"; then echo "ok: $name"; else echo "FAIL: $name" >&2; FAILED=1; fi
}
called() { grep -qF -- "$1" "$STUB_LOG"; }
not_called() { ! grep -qF -- "$1" "$STUB_LOG"; }
nothing_ran() { [ ! -s "$STUB_LOG" ]; }

run "missing project and bucket" 1 "SKILLCHECK_STATE_BUCKET" SKILLCHECK_PROJECT= SKILLCHECK_STATE_BUCKET=
check "nothing ran when variables are missing" nothing_ran

run "missing mail sender" 1 "SKILLCHECK_MAIL_FROM" SKILLCHECK_MAIL_FROM=

touch "$REPO/dirty-file"
run "dirty tree" 1 "uncommitted changes"
check "nothing ran on a dirty tree" nothing_ran
rm "$REPO/dirty-file"

run "missing SMTP secret version" 1 "gcloud secrets versions add skillcheck-smtp-url" STUB_SMTP_EMPTY=1
check "first apply was limited to targets" called "-target=google_secret_manager_secret.this"
check "exactly one apply, limited to targets" \
  bash -c '[ "$(grep -c "^terraform .* apply" "$STUB_LOG")" = 1 ] && grep "^terraform .* apply" "$STUB_LOG" | grep -q -- -target'
check "no build without the SMTP URL" not_called "docker build"
check "no rollout without the SMTP URL" not_called "run deploy"

MS_VARS=(SKILLCHECK_MS_TENANT_ID=00000000-0000-0000-0000-000000000001 SKILLCHECK_MS_CLIENT_ID=00000000-0000-0000-0000-000000000002)

run "Microsoft Graph tenant without a client ID" 1 "SKILLCHECK_MS_CLIENT_ID is missing" \
  SKILLCHECK_MS_TENANT_ID=00000000-0000-0000-0000-000000000001
check "nothing ran with only the tenant ID" nothing_ran
run "Microsoft Graph client ID without a tenant" 1 "SKILLCHECK_MS_TENANT_ID is missing" \
  SKILLCHECK_MS_CLIENT_ID=00000000-0000-0000-0000-000000000002
check "nothing ran with only the client ID" nothing_ran

run "missing Microsoft Graph secret version" 1 \
  "gcloud secrets versions add skillcheck-ms-client-secret --project my-project --data-file=-" \
  "${MS_VARS[@]}" STUB_MS_EMPTY=1
check "the Graph secret prompt reads the value hidden" bash -c 'grep -qF "read -rsp \"Client secret: \" u" "$OUT_LOG"'
check "with Graph the SMTP secret is not checked" not_called "skillcheck-smtp-url"
check "no build without the Graph secret" not_called "docker build"
check "no second apply without the Graph secret" \
  bash -c '[ "$(grep -c "^terraform .* apply" "$STUB_LOG")" = 1 ]'

run "Microsoft Graph without an SMTP URL" 0 "https://example.test" "${MS_VARS[@]}" STUB_SMTP_EMPTY=1
check "the Graph secret is checked" called "gcloud secrets versions list skillcheck-ms-client-secret"
check "the Graph IDs reach both applies" \
  bash -c '[ "$(grep -c -- "-var ms_tenant_id=00000000-0000-0000-0000-000000000001 -var ms_client_id=00000000-0000-0000-0000-000000000002" "$STUB_LOG")" = 2 ]'
check "with Graph the server is deployed" called "run deploy skillcheck"

run "migration failure stops before the rollout" 1 "Migration failed" STUB_JOB_FAIL=1
check "migration was attempted" called "run jobs execute"
check "server was not redeployed" not_called "run deploy"
check "the sweep job keeps its image when the migration fails" not_called "run jobs update skillcheck-sweep"

run "full run" 0 "https://example.test"
check "server was deployed" called "run deploy skillcheck"
line() { grep -nF -- "$1" "$STUB_LOG" | head -n1 | cut -d: -f1; }
in_order() { # in_order PATTERN... : first matches appear in increasing line order
  local prev=0 n
  for pat in "$@"; do
    n="$(line "$pat")"
    [ -n "$n" ] && [ "$n" -gt "$prev" ] || return 1
    prev="$n"
  done
}
check "steps run in order" in_order " init " "-target=google_project_service" "secrets versions list" \
  "auth print-access-token" "docker login" "docker build" "docker push" "run jobs update" "run jobs execute" \
  "run deploy" "update-traffic skillcheck --to-latest" "run services describe skillcheck" "curl"
check "the sweep job gets the new image" \
  called "gcloud run jobs update skillcheck-sweep --image europe-west1-docker.pkg.dev/my-project/skillcheck/skillcheck:"
check "the sweep job is updated after the migrations, before the rollout" \
  in_order "run jobs execute skillcheck-migrate" "run jobs update skillcheck-sweep" "run deploy"
check "registry login uses a token, not a credential helper" not_called "configure-docker"
check "docker login gets the token on stdin" \
  called "docker login -u oauth2accesstoken --password-stdin https://europe-west1-docker.pkg.dev"
check "the token reached docker login" called "docker login got the token on stdin"
check "the image is built with the data region" called "docker build --platform linux/amd64 --build-arg VITE_DATA_REGION=europe-west1 "
check "the token is never logged or printed" \
  bash -c '! grep -qF STUB-SECRET-TOKEN "$STUB_LOG" "$OUT_LOG"'
check "health check hits the run.app URL" \
  called "curl -fsS https://skillcheck-abc123-ew.a.run.app/api/health"
check "no DNS records without a domain" bash -c '! grep -qF STUB-DNS-RECORD "$OUT_LOG"'
check "no platform admins by default" called "-var platform_admin_emails= -var"
check "no alert email by default" called "-var alert_email= "
check "no landing page by default" bash -c '! grep -qE "^(pnpm|node) " "$STUB_LOG"'
check "empty site domain reaches Terraform" called "-var site_domain= "
check "no Microsoft Graph by default" called "-var ms_tenant_id= -var ms_client_id= "
check "SMTP secret is checked by default" called "gcloud secrets versions list skillcheck-smtp-url"
check "Graph secret is not checked by default" not_called "versions list skillcheck-ms-client-secret"
check "no site DNS records without a site domain" bash -c '! grep -qF STUB-SITE-DNS-RECORD "$OUT_LOG"'

run "platform admins" 0 "https://example.test" SKILLCHECK_PLATFORM_ADMINS=ops@example.test,second@example.test
check "platform admins reach both applies" \
  bash -c '[ "$(grep -c -- "-var platform_admin_emails=ops@example.test,second@example.test " "$STUB_LOG")" = 2 ]'

run "alert email" 0 "https://example.test" SKILLCHECK_ALERT_EMAIL=alerts@example.test
check "alert email reaches both applies" \
  bash -c '[ "$(grep -c -- "-var alert_email=alerts@example.test " "$STUB_LOG")" = 2 ]'

run "custom domain: DNS records printed even when the health check fails" 1 "STUB-DNS-RECORD" \
  SKILLCHECK_DOMAIN=skillcheck.example.com STUB_CURL_FAIL=1
check "DNS records come before the health check" \
  bash -c '[ "$(grep -nF STUB-DNS-RECORD "$OUT_LOG" | cut -d: -f1)" -lt "$(grep -nF "==> Health check" "$OUT_LOG" | cut -d: -f1)" ]'
run "landing page" 0 "Landing page: https://site.example.test" SKILLCHECK_SITE_DOMAIN=site.example.test
check "site domain reaches both applies" \
  bash -c '[ "$(grep -c -- "-var site_domain=site.example.test" "$STUB_LOG")" = 2 ]'
check "site is built with the app and site URLs" \
  called "pnpm --filter @skillcheck/web build:site VITE_APP_URL=https://example.test VITE_SITE_URL=https://site.example.test VITE_DATA_REGION=europe-west1"
check "site is uploaded to the Terraform site" \
  called "node scripts/deploy-site.mjs --site skillcheck-123 --project my-project --dir apps/web/dist-site"
check "the uploader gets the token on stdin" called "node got the token on stdin"
check "the token is never logged or printed with a site" \
  bash -c '! grep -qF STUB-SECRET-TOKEN "$STUB_LOG" "$OUT_LOG"'
check "site goes out after the server, before the health check" \
  in_order "run deploy" "pnpm install --frozen-lockfile" "build:site" "node scripts/deploy-site.mjs" "curl"
check "site DNS records and web.app address are printed" \
  bash -c 'grep -qF STUB-SITE-DNS-RECORD "$OUT_LOG" && grep -qF https://skillcheck-123.web.app "$OUT_LOG"'

run "upload failure fails the deploy at the end" 1 "but the landing page was not" \
  SKILLCHECK_DOMAIN=app.example.test SKILLCHECK_SITE_DOMAIN=site.example.test STUB_NODE_FAIL=1
check "the failed upload is reported when it happens" \
  bash -c 'grep -qF "FAIL: the landing page was not built or uploaded" "$OUT_LOG"'
check "after a failed upload the DNS records are still printed" \
  bash -c 'grep -qF STUB-DNS-RECORD "$OUT_LOG" && grep -qF STUB-SITE-DNS-RECORD "$OUT_LOG"'
check "after a failed upload the health check still runs" called "curl -fsS https://skillcheck-abc123-ew.a.run.app/api/health"
check "the token is never printed after a failed upload" \
  bash -c '! grep -qF STUB-SECRET-TOKEN "$STUB_LOG" "$OUT_LOG"'

run "site build failure fails the deploy at the end" 1 "but the landing page was not" \
  SKILLCHECK_SITE_DOMAIN=site.example.test STUB_SITE_BUILD_FAIL=1
check "nothing is uploaded after a failed build" not_called "node scripts/deploy-site.mjs"
check "after a failed build the health check still runs" called "curl -fsS"

check "the site DNS records can be shown without a deploy" \
  bash -c 'grep -qF "terraform -chdir=infra apply -refresh-only" "$1"' _ "$SRC/scripts/deploy.sh"

# Bash before 4.4 fails on an empty array under set -u unless guarded.
check "no bare array expansion of APPLY_ARGS" \
  bash -c '! grep -n "[^+]\"\${APPLY_ARGS\[@\]}\"" "$1"' _ "$SRC/scripts/deploy.sh"

[ "$FAILED" -eq 0 ] || exit 1
echo "Deploy script tests passed."
