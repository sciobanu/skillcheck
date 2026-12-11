#!/usr/bin/env bash
# Builds the production image and checks it end to end against a throwaway
# Postgres and Mailpit. Needs bash, docker, curl and python3.
# Usage: scripts/smoke-image.sh
set -euo pipefail

cd "$(dirname "$0")/.."

rand() { head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }

SUFFIX="$(rand 6)"
NET="skillcheck-smoke-$SUFFIX"
PG="$NET-pg"
MAIL="$NET-mail"
APP="$NET-app"
IMAGE="skillcheck-smoke:$SUFFIX"

# Throwaway values, generated per run.
PG_PASSWORD="$(rand 16)"
APP_DB_PASSWORD="$(rand 16)"
SESSION_SECRET="$(rand 32)"
KEY_SECRET="$(rand 32)"

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "--- smoke test failed; server log:" >&2
    docker logs "$APP" >&2 2>&1 || true
  fi
  docker rm -f "$APP" "$PG" "$MAIL" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker rmi -f "$IMAGE" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

host_port() { docker port "$1" "$2/tcp" | head -n1 | sed 's/.*://'; }

echo "==> Building image"
docker build --platform linux/amd64 -t "$IMAGE" .
echo "Image size: $(docker image inspect "$IMAGE" --format '{{.Size}}' | python3 -c 'import sys; print(round(int(sys.stdin.read()) / 1e6), "MB")')"

echo "==> Starting Postgres and Mailpit"
docker network create "$NET" >/dev/null
docker run -d --name "$PG" --network "$NET" \
  -e POSTGRES_PASSWORD="$PG_PASSWORD" -e POSTGRES_DB=skillcheck postgres:16 >/dev/null
docker run -d --name "$MAIL" --network "$NET" -p 127.0.0.1::8025 axllent/mailpit >/dev/null

# The server is started after the first successful query, not just pg_isready:
# the postgres image restarts once while it initializes.
for _ in $(seq 1 60); do
  docker exec "$PG" psql -U postgres -d skillcheck -tAc 'select 1' >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$PG" psql -U postgres -d skillcheck -tAc 'select 1' >/dev/null 2>&1 || fail "Postgres did not become ready"

echo "==> Running migrations"
migrate_out="$(docker run --rm --network "$NET" \
  -e DB_HOST="$PG" -e DB_PORT=5432 -e DB_NAME=skillcheck \
  -e DB_ADMIN_USER=postgres -e DB_ADMIN_PASSWORD="$PG_PASSWORD" \
  -e DB_PASSWORD="$APP_DB_PASSWORD" \
  "$IMAGE" node dist/migrate.js 2>&1)" || { echo "$migrate_out" >&2; fail "migrate command failed"; }
echo "$migrate_out"
echo "$migrate_out" | grep -q "Database ready." || fail "migration did not report ready"

echo "==> Starting the server"
docker run -d --name "$APP" --network "$NET" -p 127.0.0.1::8080 \
  -e DB_HOST="$PG" -e DB_PORT=5432 -e DB_NAME=skillcheck \
  -e DB_USER=skillcheck_app -e DB_PASSWORD="$APP_DB_PASSWORD" \
  -e SESSION_SECRET="$SESSION_SECRET" -e KEY_SECRET="$KEY_SECRET" \
  -e APP_URL=http://localhost:8080 \
  -e SMTP_URL="smtp://$MAIL:1025" -e MAIL_FROM=noreply@example.test \
  -e TRUST_PROXY=1 \
  "$IMAGE" >/dev/null
BASE="http://127.0.0.1:$(host_port "$APP" 8080)"
MAIL_API="http://127.0.0.1:$(host_port "$MAIL" 8025)"

for _ in $(seq 1 30); do
  curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break
  sleep 1
done

echo "==> Checks"
code="$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/health")"
[ "$code" = "200" ] || fail "GET /api/health returned $code"
echo "ok: health 200"

headers="$(curl -sS -D - -o /dev/null "$BASE/app/members")"
echo "$headers" | head -n1 | grep -q " 200" || fail "GET /app/members did not return 200"
echo "$headers" | grep -qi '^content-type: text/html' || fail "GET /app/members is not HTML"
echo "$headers" | grep -qi '^content-security-policy:' || fail "GET /app/members has no content-security-policy header"
echo "ok: /app/members is HTML with a CSP"

nope="$(curl -sS -w '\n%{http_code}' "$BASE/api/nope")"
[ "$(echo "$nope" | tail -n1)" = "404" ] || fail "GET /api/nope did not return 404"
echo "$nope" | head -n1 | python3 -c 'import json,sys; json.load(sys.stdin)' || fail "GET /api/nope body is not JSON"
echo "ok: /api/nope is a JSON 404"

code="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/api/auth/signup" \
  -H 'content-type: application/json' \
  -d '{"companyName":"Smoke Test Co","name":"Smoke Tester","email":"smoke@example.test","password":"smoke-test-password-1","acceptDpa":true}')"
[ "$code" = "201" ] || fail "POST /api/auth/signup returned $code"
echo "ok: signup 201"

received=0
for _ in $(seq 1 20); do
  received="$(curl -fsS "$MAIL_API/api/v1/messages" | python3 -c 'import json,sys; print(json.load(sys.stdin)["total"])' 2>/dev/null || echo 0)"
  [ "$received" -ge 1 ] && break
  sleep 1
done
[ "$received" -ge 1 ] || fail "Mailpit received no verification email"
echo "ok: verification email received"

# The bundle legitimately contains the placeholder constant the config rejects
# (PLACEHOLDER_SECRET); anything else with change-me would be a leaked value.
leaks="$(docker run --rm "$IMAGE" sh -c 'grep -r change-me /app | grep -v PLACEHOLDER_SECRET || true')"
[ -z "$leaks" ] || fail "image contains a change-me string: $leaks"
envfiles="$(docker run --rm "$IMAGE" sh -c 'find /app -name ".env*"')"
[ -z "$envfiles" ] || fail "image contains .env files: $envfiles"
echo "ok: no .env file, no change-me string"

echo "Smoke test passed."
