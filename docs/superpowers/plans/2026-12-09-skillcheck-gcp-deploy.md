# SkillCheck Google Cloud Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make what plan 1 built (accounts, workspaces, members) runnable in production on Google Cloud, from one command, with step-by-step instructions in the README.

**Architecture:**
- **Container:** one Docker image holds the API and the built web app. The API serves the web pages, so everything is same-origin.
- **Google Cloud:** in the owner's own Google Cloud project, in one EU region:
  - Cloud Run runs the image, with HTTPS included;
  - Cloud SQL for PostgreSQL 16 stores the data, reached through Cloud Run's built-in Cloud SQL connection (an encrypted tunnel; no network to manage);
  - Secret Manager holds the secrets;
  - Artifact Registry stores the images.
- **Email:** any SMTP email provider, through the SMTP mailer the API already has.
- **Migrations:** a Cloud Run job runs the same image with the migrate command before each new server version is rolled out. Only that job gets the database owner's password.
- **Infrastructure as code:** Terraform, with tests that run without a Google account.
- **Deploying:** one script applies the infrastructure, builds and pushes the image, runs the migration job, then rolls out the new server version.

**Tech Stack:** Node 22, TypeScript 5 (strict, ESM), pnpm 9, esbuild, Docker (linux/amd64, Debian slim), Terraform ≥ 1.9 with the `google` provider, `@fastify/static`, `@fastify/helmet`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md`. Hosting and region are builder's calls (section 9, default EU). Data must be encrypted in transit and at rest, and backups may hold deleted data for up to 30 days (section 5.8). Plan 1 (`2026-12-09-skillcheck-r1-p1-foundation.md`) is done; its follow-ups are in `2026-12-09-skillcheck-r1-p1-followups.md`. This plan takes the deployment items from that list.

**Sister plan:** `2026-12-09-skillcheck-aws-deploy.md` deploys the same app to AWS. Tasks 1–4 here (configuration, web serving, build, image) match its Tasks 1, 3, 4 and 5, apart from platform details: here Unix-socket connections and `linux/amd64`; there TLS to RDS, SES and `linux/arm64`. Whichever plan runs second keeps what the first built and adds only its own platform's parts, so that both deployments work from the same code. Google Cloud is the cheaper start (about $15 a month against $45–60 at low traffic).

**Decisions made for this plan:**

| Question | Decision | Why |
|---|---|---|
| Compute | Cloud Run service, 1 vCPU / 512 MiB, billed per request, 0 to 1 instances | Costs nothing while idle; HTTPS and a public URL are included. One instance at most, because the sign-in rate limits are kept in memory. |
| Database | Cloud SQL PostgreSQL 16, `db-f1-micro`, 10 GB SSD, single zone, encrypted, 30 daily backups kept, point-in-time recovery, deletion protection | Cheapest that meets section 5.8. Unlike Heroku's cheapest plan, it allows the second, restricted database user (`skillcheck_app`) that row-level security relies on. Move to a dedicated-core tier and high availability once customers pay. |
| Database connection | Cloud Run's built-in Cloud SQL connection (a Unix socket under `/cloudsql/`). The instance has no authorized networks and accepts only encrypted connections. | Encrypted in transit with no VPC, connector or NAT to manage or pay for. |
| Web pages | Served by the API with `@fastify/static` | One origin: no CORS, and the session cookie just works. One less service. |
| Email | An SMTP provider of the owner's choice, configured as a secret `SMTP_URL` | Google Cloud has no email service of its own. The existing `SmtpMailer` works unchanged. |
| Rate limits | In-memory store, `max_instance_count = 1` | Correct with one instance. A shared store comes when a second instance is needed; the README says so. |
| Infrastructure as code | Terraform in `infra/`; state in a private, versioned Cloud Storage bucket | The standard tool for Google Cloud, re-runnable, and testable with `terraform test` and a mocked provider. The state holds generated passwords, so it lives in a private bucket, not on a laptop or in git. |
| Releases | Terraform owns the infrastructure; the deploy script owns the image version (`gcloud run jobs update` and `gcloud run deploy`). Terraform ignores image changes. | The migration job must finish before the new server version starts; a script orders that clearly, and Terraform never rolls the image back by accident. |
| Region | `europe-west1` (Belgium) by default, configurable | Spec default is EU; one of Google's lower-priced regions. |
| Address | The Cloud Run URL (`https://skillcheck-<project number>.<region>.run.app`) by default; a custom domain is optional | Works on day one with no domain. Cloud Run domain mapping is added when `domain` is set. |
| Account | The owner's own Google Cloud project and billing account. Never the employer's. | This is a personal project. |
| Cost guard | A billing budget of $30 a month, alerting the billing account's admins at 50%, 90% and 100% | A personal account needs a tripwire. |

## Global Constraints

- Node 22 LTS, TypeScript `strict: true`, ES modules, pnpm 9 workspaces. No hand-written JavaScript files.
- **The repo is public.** Commit no project ID, project number, billing account ID, domain, email address or secret. These come from environment variables at deploy time. Terraform state, `*.tfvars` and `.terraform/` are git-ignored.
- The running server must never receive the database owner's credentials (plan 1, final review). Only the migration job gets them.
- Data is encrypted in transit and at rest: HTTPS on Cloud Run, encrypted-only connections to Cloud SQL, encrypted Cloud SQL storage. Backups are kept for 30 days (spec 5.8).
- Local development keeps working exactly as the README "Run locally" section describes (Mailpit, `DATABASE_URL`, `.env`).
- Cost at the default sizes stays around $15 a month with little traffic. The README states the estimate.

## Review Focus

1. **Behind Google's front end, the server must see the client's real IP, and a client must not be able to fake it.** Otherwise every user shares one sign-in rate limit, or an attacker sends a made-up `X-Forwarded-For` to dodge it. `TRUST_PROXY` is a hop count, not `true`: with `true`, Fastify takes the leftmost address, which the client controls. Pinned by tests in Task 1 (with 1 hop, a client-supplied `X-Forwarded-For: 6.6.6.6, 203.0.113.7` gives `req.ip` = `203.0.113.7`). The first real deploy in Task 6 confirms Cloud Run's header shape.
2. **Refreshing a deep link must show the page, not a 404 or JSON.** This covers `/app/members`, and `/join?token=…` opened from an email. Unknown `/api/*` paths must still return a JSON 404. Pinned in Task 2.
3. **The security headers must not break the app.** The brand palette is written into a `<style>` element at runtime, and the web app loads Roboto, Roboto Mono and Material Symbols from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`). The CSP must allow exactly these and nothing else. Pinned in Task 2 (header test) and Task 4 (smoke test loads the page and checks the headers).
4. **No secret ever appears in plain text.** That covers the service and job definitions, the image, logs, Terraform outputs and the repo. Pinned in Task 5 (Terraform tests: passwords only as secret references; the admin password only on the job; the server's service account can read only its own secrets) and Task 4 (image grep in the smoke test).
5. **A failed deploy must not take the site down.** If the migration job fails, the new server version must not be rolled out; if the new version fails to start, the old one keeps serving. Pinned in Task 6 (the script stops when the job fails; Cloud Run keeps serving the last healthy revision when a new one fails its startup probe, which uses `/api/health`).

---

### Task 1: Production configuration and lifecycle in the API

**Files:**
- Modify: `apps/api/src/config.ts`, `apps/api/src/server.ts`, `apps/api/src/app.ts`, `.env.example`
- Test: `apps/api/test/config.test.ts`, `apps/api/test/proxy.test.ts`

**Interfaces:**
- **Database connection settings.** Config accepts either `DATABASE_URL`, or the parts `DB_HOST`, `DB_PORT` (default 5432), `DB_NAME`, `DB_USER` and `DB_PASSWORD`. It builds the URL, URL-encoding the user and password.
  - When `DB_HOST` starts with `/` (a Unix socket folder, as Cloud Run provides), the URL is `postgres://<user>:<password>@/<name>?host=<encoded socket folder>`, which postgres.js understands.
  - If both forms are present, `DATABASE_URL` wins. If neither is complete, config fails with a message naming the missing keys.
  - Export `buildDatabaseUrl(parts: { host: string; port: number; name: string; user: string; password: string }): string` from `config.ts`; Task 3's migrate entry uses it too.
- **`TRUST_PROXY`:** a whole number of trusted proxy hops, default `0`. Fastify 5 ignores a numeric `trustProxy`, so `buildApp` passes the function `(_addr, i) => i < hops` (0 means `false`). Never `true`, never the bare number. Safe only where the server is reachable solely through the trusted proxy (Cloud Run).
- `Config` gains `trustProxy: number` and `webDist?: string` (from `WEB_DIST`, used by Task 2).
- **`server.ts`:**
  - On `SIGTERM`/`SIGINT` it calls `app.close()`, then closes the database client, then exits with code 0.
  - A second signal exits immediately.
  - The shutdown waits at most 8 seconds (Cloud Run allows 10).

- [ ] **Step 1: Write the failing tests**
  ```ts
  it('builds DATABASE_URL from DB_* parts, encoding the password', () => {
    const c = parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: 'db.example', DB_NAME: 'skillcheck', DB_USER: 'skillcheck_app', DB_PASSWORD: 'p@ss/w:rd' });
    expect(c.databaseUrl).toBe('postgres://skillcheck_app:p%40ss%2Fw%3Ard@db.example:5432/skillcheck');
  });
  it('builds a socket URL when DB_HOST is a folder', () => {
    const c = parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: '/cloudsql/proj:europe-west1:skillcheck', DB_NAME: 'skillcheck', DB_USER: 'skillcheck_app', DB_PASSWORD: 'pw' });
    expect(c.databaseUrl).toBe('postgres://skillcheck_app:pw@/skillcheck?host=%2Fcloudsql%2Fproj%3Aeurope-west1%3Askillcheck');
  });
  it('names the missing DB_* keys', () => expect(() => parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: 'h' })).toThrow(/DB_NAME.*DB_USER.*DB_PASSWORD/));
  it('rejects TRUST_PROXY values that are not a whole number', () => expect(() => parseConfig({ ...base, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/));
  it('with 1 trusted hop, req.ip is the address the proxy added, not one the client supplied', async () => {
    /* app with trustProxy 1 and a test route returning req.ip; inject with remoteAddress '169.254.1.1' and header x-forwarded-for '6.6.6.6, 203.0.113.7' → '203.0.113.7' */
  });
  it('without TRUST_PROXY X-Forwarded-For is ignored', async () => { /* → '169.254.1.1' */ });
  ```
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test config proxy`. Expected: FAIL.
- [ ] **Step 3:** Implement the settings and the shutdown handling. Add the new keys to `.env.example`, commented out, with a note marking them production-only. Leave the local values unchanged.
- [ ] **Step 4:** Run the whole api suite and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): production config, socket connections, trusted proxy hops and graceful shutdown`.

### Task 2: Serving the web app, with security headers

**Files:**
- Create: `apps/api/src/http/web.ts`
- Modify: `apps/api/src/app.ts`, `apps/api/package.json`
- Test: `apps/api/test/web.test.ts`

**Interfaces:**
- `registerWeb(app: FastifyInstance, webDist: string): void` is called by `buildApp` only when `config.webDist` is set.
- **Files:** serves files from `webDist` with `@fastify/static`.
  - Anything under `/assets/` gets `Cache-Control: public, max-age=31536000, immutable`.
  - `index.html` gets `Cache-Control: no-cache`.
- **Page fallback:** a GET whose path doesn't start with `/api/` and matches no file returns `index.html` (status 200, `text/html`). Anything under `/api/` keeps the JSON 404 `{ error: 'Not found' }`.
- **Security headers:** applied to every response via `@fastify/helmet`.
  - CSP:
    - `default-src 'self'`;
    - `script-src 'self'`;
    - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` (inline is needed for the runtime `#brandcss` style element);
    - `font-src 'self' https://fonts.gstatic.com`;
    - `img-src 'self' data:`;
    - `connect-src 'self'`;
    - `frame-ancestors 'none'`;
    - `base-uri 'self'`;
    - `form-action 'self'`.
  - HSTS with max-age 1 year, and `Referrer-Policy: no-referrer`.

- [ ] **Step 1: Write the failing tests.** Build an app with `webDist` pointing at a temporary folder containing `index.html` and `assets/app-abc123.js`.
  ```ts
  it('serves index.html for deep links like /app/members and /join?token=x', async () => { /* 200, text/html, body contains the marker */ });
  it('keeps JSON 404 for unknown /api paths', async () => { /* GET /api/nope → 404 { error: 'Not found' } */ });
  it('caches hashed assets for a year and index.html never', async () => {});
  it('sends the CSP and other security headers on pages and API responses', async () => { /* content-security-policy contains "default-src 'self'", "frame-ancestors 'none'" and "https://fonts.gstatic.com"; strict-transport-security present */ });
  it('without WEB_DIST nothing is served at /', async () => { /* 404 */ });
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the whole api suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): serve the web app with page fallback and security headers`.

### Task 3: Production build

**Files:**
- Create: `apps/api/build.ts`, `apps/api/src/migrate.ts`
- Modify: `apps/api/src/db/provision.ts`, `apps/api/package.json`, root `package.json`
- Test: `apps/api/test/build.test.ts`

**Interfaces:**
- **`provisionDatabase` paths.** `provisionDatabase(adminDb, appPassword, paths?: { migrationsFolder: string; rlsSqlPath: string })`. The defaults are the current source paths, so `db:setup` and the tests don't change.
- **`src/migrate.ts`** is the production migrate entry point:
  - Admin connection: `DB_ADMIN_USER` and `DB_ADMIN_PASSWORD`, with `DB_HOST`, `DB_PORT` and `DB_NAME`, built with `buildDatabaseUrl` from Task 1.
  - App role password: from `DB_PASSWORD`.
  - It calls `provisionDatabase` with the paths next to the bundle (`dist/drizzle`, `dist/rls.sql`), logs `Database ready.`, and exits 0. On error it logs the message (never a password or URL) and exits 1.
- **`build.ts`** uses esbuild to bundle `src/server.ts` and `src/migrate.ts` into `dist/server.js` and `dist/migrate.js`:
  - format esm, platform node, target node22;
  - `@node-rs/argon2` stays external (native module);
  - a banner provides `createRequire` for CommonJS dependencies;
  - it copies `drizzle/` to `dist/drizzle` and `src/db/rls.sql` to `dist/rls.sql`.
- **Scripts:**
  - `apps/api`: `build` runs `tsx build.ts`; `start` becomes `node dist/server.js`.
  - Root: `build` runs `pnpm --filter @skillcheck/web build && pnpm --filter @skillcheck/api build`.

- [ ] **Step 1: Write the failing test** `apps/api/test/build.test.ts`. It runs the build into a temporary out dir, then:
  ```ts
  it('bundles server and migrate with the migrations next to them', () => { /* dist/server.js, dist/migrate.js, dist/rls.sql, dist/drizzle/meta/_journal.json exist */ });
  it('the bundled migrate provisions a fresh database', async () => { /* Testcontainers Postgres; run `node dist/migrate.js` with DB_* and DB_ADMIN_* env; exit code 0; skillcheck_app can log in with DB_PASSWORD; memberships has RLS forced */ });
  it('a failed migrate exits 1 without printing the password', async () => { /* wrong DB_ADMIN_PASSWORD → exit 1; stderr does not contain it */ });
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `pnpm build`, then the api suite. Expected: PASS.
- [ ] **Step 5:** Commit `build: bundle the API and the migrate entry for production`.

### Task 4: Docker image, with a smoke test in CI

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `scripts/smoke-image.sh`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- **Multi-stage Dockerfile,** built for `linux/amd64` (Cloud Run's platform).
  - **Build stage:** `node:22-bookworm-slim`. Runs `corepack enable`, `pnpm install --frozen-lockfile`, then `pnpm build`.
  - **Runtime stage:** `node:22-bookworm-slim` with `NODE_ENV=production`:
    - only the production dependencies the API needs (`pnpm --filter @skillcheck/api deploy --prod /out`, or equivalent);
    - `apps/api/dist` and `apps/web/dist`;
    - `ENV WEB_DIST=/app/web PORT=8080`, `USER node`, `EXPOSE 8080`, `CMD ["node", "dist/server.js"]`.
  - The migration job runs the same image with the command `node dist/migrate.js`.
- `.dockerignore` excludes `node_modules`, `.git`, `.env*` (except `.env.example`), `.superpowers`, `.claude`, `infra/`, `coverage` and the test folders.
- **`scripts/smoke-image.sh`** builds the image and checks it end to end:
  1. Starts Postgres 16 and Mailpit in containers on a private Docker network.
  2. Runs the image with the migrate command (the `DB_*` and `DB_ADMIN_*` values).
  3. Runs the image as the server, with `SMTP_URL` pointed at Mailpit and `TRUST_PROXY=1`.
  4. Then checks:
     - `GET /api/health` returns 200;
     - `GET /app/members` returns HTML with a `content-security-policy` header;
     - `GET /api/nope` returns a JSON 404;
     - `POST /api/auth/signup` returns 201, and Mailpit received the verification email;
     - the image has no `.env` file and no `change-me` string (`docker run --rm <img> sh -c 'grep -r change-me /app || true'` is empty).
  5. Removes everything it started, even when a check fails (`trap`).
- **CI:** a second job, `image`, runs `scripts/smoke-image.sh` on ubuntu-latest after `build-and-test`.

- [ ] **Step 1:** Write `scripts/smoke-image.sh` first, and run it to see it fail (no Dockerfile).
- [ ] **Step 2:** Write the `Dockerfile` and `.dockerignore`. Run the smoke script until it passes. Report the image size (target: under 250 MB).
- [ ] **Step 3:** Add the CI job.
- [ ] **Step 4:** Commit `build: production Docker image with an end-to-end smoke test`.

### Task 5: Google Cloud infrastructure with Terraform

**Files:**
- Create: `infra/versions.tf`, `infra/variables.tf`, `infra/main.tf` (or split by area: `database.tf`, `run.tf`, `secrets.tf`, `iam.tf`, `budget.tf`), `infra/outputs.tf`, `infra/tests/skillcheck.tftest.hcl`
- Modify: `.gitignore` (adds `infra/.terraform/`, `*.tfstate*`, `*.tfvars`), `.github/workflows/ci.yml`

**Interfaces:**
- **Backend:** `backend "gcs" {}`, configured at init time with `-backend-config=bucket=...`; never committed.
- **Variables:** `project_id`, `billing_account`, `mail_from` (the sender, e.g. `SkillCheck <no-reply@example.com>`; the address must be verified with the email provider), `region` (default `europe-west1`), `domain` (default `""`), `budget_amount` (default `30`), `min_instances` (default `0`). No defaults that identify the owner.
- **APIs:** `google_project_service` enables Cloud Run, Cloud SQL Admin, Secret Manager, Artifact Registry and Billing Budgets.
- **Images:** Artifact Registry Docker repository `skillcheck` in the region, with a cleanup policy keeping the 20 newest versions.
- **Database:** `google_sql_database_instance`:
  - `POSTGRES_16`, edition `ENTERPRISE`, tier `db-f1-micro`, zonal, 10 GB SSD with autoresize;
  - `deletion_protection = true` (in Terraform and on the instance);
  - backups enabled, `retained_backups = 30` (unit `COUNT`), point-in-time recovery on;
  - IPv4 on with no authorized networks, `ssl_mode = "ENCRYPTED_ONLY"`;
  - database `skillcheck`; the built-in `postgres` user's password is a generated `random_password`.
- **Secrets** in Secret Manager:
  - `skillcheck-db-admin-password` and `skillcheck-db-app-password` (generated, 32 characters, no punctuation);
  - `skillcheck-session-secret` (generated, 64 characters);
  - `skillcheck-smtp-url`: created empty; the owner adds the value with `gcloud secrets versions add`, so it never enters Terraform state.
- **Service accounts:**
  - `skillcheck-run` (the server): `roles/cloudsql.client`; secret access on the app password, the session secret and the SMTP URL only.
  - `skillcheck-migrate` (the job): `roles/cloudsql.client`; secret access on the admin password and the app password only.
- **Migration job** `google_cloud_run_v2_job` `skillcheck-migrate`: service account `skillcheck-migrate`; command `node dist/migrate.js`; Cloud SQL volume mounted at `/cloudsql`; environment `DB_HOST=/cloudsql/<connection name>`, `DB_NAME=skillcheck`, `DB_ADMIN_USER=postgres`; secrets `DB_ADMIN_PASSWORD` and `DB_PASSWORD`; 1 task, 0 retries, 10-minute timeout.
- **Server** `google_cloud_run_v2_service` `skillcheck`:
  - service account `skillcheck-run`; `min_instance_count = var.min_instances`, `max_instance_count = 1`; 1 vCPU, 512 MiB, CPU only while handling requests;
  - Cloud SQL volume mounted at `/cloudsql`; startup probe HTTP `GET /api/health`;
  - environment:
    - database: `DB_HOST=/cloudsql/<connection name>`, `DB_NAME=skillcheck`, `DB_USER=skillcheck_app`;
    - app: `APP_URL` (`https://<domain>` when `domain` is set, otherwise `https://skillcheck-<project number>.<region>.run.app`), `TRUST_PROXY=1`, `WEB_DIST=/app/web`, `MAIL_FROM=var.mail_from`;
  - secrets: `DB_PASSWORD`, `SESSION_SECRET`, `SMTP_URL`;
  - public: `roles/run.invoker` for `allUsers`.
- **Images in Terraform:** the job and the service start from Google's public placeholder image `us-docker.pkg.dev/cloudrun/container/hello`, and both have `lifecycle { ignore_changes = [...image] }`. The deploy script sets the real image.
- **Domain (optional):** when `domain` is set, a `google_cloud_run_domain_mapping`; the output lists the DNS records to add at the domain's registrar.
- **Budget:** `google_billing_budget` on the project, `budget_amount` USD a month, threshold rules at 0.5, 0.9 and 1.0 of actual spend.
- **Outputs:** the site URL, the region, the image repository path, the job name and the DNS records (when a domain is set). No secrets.

- [ ] **Step 1: Install Terraform** (≥ 1.9) into `~/.local/bin` if it is missing. **Write the failing tests** in `infra/tests/skillcheck.tftest.hcl`, using `mock_provider "google" {}`, `mock_provider "google-beta" {}` if used, `mock_provider "random" {}`, `command = plan`, and placeholder variables (`project_id = "test-project"`, `billing_account = "000000-000000-000000"`, `mail_from = "SkillCheck <no-reply@example.com>"`):
  ```hcl
  run "database_is_protected_and_backed_up" { /* POSTGRES_16; deletion_protection true; backups enabled; retained_backups 30; point_in_time_recovery_enabled true; ssl_mode ENCRYPTED_ONLY; no authorized_networks */ }
  run "server_is_limited_to_one_instance" { /* max_instance_count == 1 */ }
  run "secrets_reach_containers_only_as_secret_references" { /* no env entry with a plain value whose name matches PASSWORD|SECRET|SMTP_URL; service secret env names == [DB_PASSWORD, SESSION_SECRET, SMTP_URL] */ }
  run "admin_password_only_in_the_migration_job" { /* job has DB_ADMIN_PASSWORD; service has no DB_ADMIN_* env */ }
  run "server_account_cannot_read_the_admin_password" { /* no secret IAM member binds skillcheck-run to skillcheck-db-admin-password */ }
  run "app_url_uses_the_domain_when_set" { /* variables { domain = "skillcheck.example.com" } → APP_URL == "https://skillcheck.example.com"; one domain mapping */ }
  run "monthly_budget_exists" {}
  ```
- [ ] **Step 2:** Run `cd infra && terraform init -backend=false && terraform test`. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `terraform fmt -check -recursive`, `terraform validate` and `terraform test`. Expected: PASS, with no Google credentials.
- [ ] **Step 5:** Add a CI job `infra` (hashicorp/setup-terraform) that runs the same three commands.
- [ ] **Step 6:** Commit `feat(infra): Google Cloud infrastructure for the database, server, migrations and secrets`.

### Task 6: The deploy command and README "Deploy to Google Cloud"

**Files:**
- Create: `scripts/deploy.sh`
- Modify: `README.md` (a new "Deploy to Google Cloud" section after "Run locally", and the Plans list; nothing else touched)

**Interfaces:**
- **`scripts/deploy.sh`** reads `SKILLCHECK_PROJECT`, `SKILLCHECK_BILLING_ACCOUNT`, `SKILLCHECK_STATE_BUCKET`, `SKILLCHECK_MAIL_FROM`, and optionally `SKILLCHECK_REGION` and `SKILLCHECK_DOMAIN`. It refuses to run without the required ones and prints which are missing. It also refuses when the working tree has uncommitted changes. Then it:
  1. Runs `terraform init` with the state bucket and `terraform apply` with the variables (interactive approval of the plan).
  2. Checks that the `skillcheck-smtp-url` secret has a version. If not, it stops and prints the `gcloud secrets versions add` command to run.
  3. Builds the image for `linux/amd64`, tagged with the short git SHA, and pushes it to Artifact Registry (`gcloud auth configure-docker <region>-docker.pkg.dev`).
  4. Updates the migration job to the new image and runs it with `gcloud run jobs execute skillcheck-migrate --wait`. If the job fails, it stops: the server keeps its current version.
  5. Rolls out the server with `gcloud run deploy skillcheck --image <image>`.
  6. Calls `GET <url>/api/health`, then prints the site URL and the command to read the logs.
- **README "Deploy to Google Cloud"** gives numbered steps:
  1. **Prerequisites:** a Google Cloud account with billing (personal, not an employer's), the `gcloud` CLI, Terraform ≥ 1.9, Docker, Node 22 + corepack. A domain is optional.
  2. **One-time setup:**
     - create a project and link billing;
     - `gcloud auth login` and `gcloud auth application-default login`;
     - create the private, versioned state bucket in the EU (`gcloud storage buckets create … --location=EU --uniform-bucket-level-access`, then turn on versioning);
     - choose an SMTP email provider, verify the sending address or domain there, and note its SMTP URL and the sender address (`SKILLCHECK_MAIL_FROM`).
  3. **First deploy:** export the variables and run `scripts/deploy.sh`. Explain what happens: the APIs are turned on, the database is created (about 10 minutes), the script stops to ask for the SMTP URL, then the migration job prepares the database and the site comes up. Run it again after adding the SMTP URL.
  4. **Check it works:** open `<url>/signup`, sign up, and receive the verification email.
  5. **Custom domain (optional):** set `SKILLCHECK_DOMAIN`, deploy, add the printed DNS records at the registrar; the certificate follows within about an hour.
  6. **Every later deploy:** commit, then run `scripts/deploy.sh`. Migrations must stay compatible with the running version, because the old version serves while the new one is prepared.
  7. **Logs:** `gcloud run services logs read skillcheck --region <region>` (and the job's logs).
  8. **Rollback:** `gcloud run services update-traffic skillcheck --to-revisions <earlier revision>=100`, or redeploy an earlier commit.
  9. **Costs:** an estimate table for the default sizes (Cloud SQL `db-f1-micro` is most of it; Cloud Run within the free allowance at low traffic), and what is deliberately left out (high availability, a dedicated-core database, a second instance, always-warm instance via `min_instances = 1`) and when to add each.
  10. **Tearing down:** turn off deletion protection on the database, `terraform destroy`, then delete the state bucket. Backups go with the instance.
- **Limits stated plainly:** one instance (the rate-limit store is in memory), a single-zone database on a shared core, the first visit after a quiet period takes a few seconds, and no error monitoring yet.
- **Plans list:** the deployment bullet points to this plan.

- [ ] **Step 1:** Write `scripts/deploy.sh`. Run `bash -n scripts/deploy.sh` and `shellcheck scripts/deploy.sh` if available. Check the refusal paths: missing variables, a dirty tree, and a missing SMTP secret version (with `gcloud` stubbed on `PATH`).
- [ ] **Step 2:** Write the README section, then check every command, variable and secret name in it against the script and `infra/`.
- [ ] **Step 3:** Commit `docs: deploy to Google Cloud with one command`.

---

## Done means

- `pnpm typecheck && pnpm test` pass locally and in CI.
- `scripts/smoke-image.sh` passes in CI. The image starts, migrates a fresh database, serves the web app and the API with security headers, signs a user up and sends the verification email.
- `terraform fmt -check`, `terraform validate` and `terraform test` pass in CI without Google credentials.
- The README lets the owner deploy from a clean machine to their own Google Cloud project.
- **First real deploy.** Done by the owner, or by the controller once the owner has signed `gcloud` in and given the project details. `scripts/deploy.sh` succeeds. `<url>/signup` works over HTTPS. The verification email arrives. Inviting a colleague works. A request with a made-up `X-Forwarded-For` is still rate-limited by its real address (Review Focus 1).
