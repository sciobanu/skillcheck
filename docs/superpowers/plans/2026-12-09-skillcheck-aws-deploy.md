# SkillCheck AWS Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make what plan 1 built (accounts, workspaces, members) runnable in production on AWS, from one command, with step-by-step instructions in the README.

**Architecture:**
- **Container:** one Docker image holds the API and the built web app. The API serves the web pages, so everything is same-origin.
- **AWS:** in the owner's personal account, in one EU region:
  - ECS Fargate runs the image behind an Application Load Balancer with HTTPS;
  - RDS PostgreSQL 16 stores the data;
  - SES sends email;
  - Secrets Manager holds the secrets;
  - Route 53 serves the domain.
- **Migrations:** a short-lived "migrate" container in the same task brings the database up to date before the server container starts. Only that container gets the database owner's password.
- **Infrastructure as code:** AWS CDK in TypeScript.
- **Deploying:** one script builds and pushes the image, then runs `cdk deploy`.

**Tech Stack:** Node 22, TypeScript 5 (strict, ESM), pnpm 9, esbuild, Docker (linux/arm64, Debian slim), AWS CDK v2, `@aws-sdk/client-sesv2`, `@fastify/static`, `@fastify/helmet`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md`. Hosting and region are builder's calls (section 9, default EU). Data must be encrypted in transit and at rest, and backups may hold deleted data for up to 30 days (section 5.8). Plan 1 (`2026-12-09-skillcheck-r1-p1-foundation.md`) is done; its follow-ups are in `2026-12-09-skillcheck-r1-p1-followups.md`. This plan takes the deployment items from that list.

**Sister plan:** `2026-12-09-skillcheck-gcp-deploy.md` deploys the same app to Google Cloud. Tasks 1, 3, 4 and 5 here (configuration, web serving, build, image) match its Tasks 1–4, apart from platform details: here TLS to RDS, SES and `linux/arm64`; there Unix-socket connections and `linux/amd64`. Whichever plan runs second keeps what the first built and adds only its own platform's parts, so that both deployments work from the same code.

**Decisions made for this plan:**

| Question | Decision | Why |
|---|---|---|
| Compute | ECS Fargate, 1 task, 0.25 vCPU / 0.5 GB, ARM64 | Supports a migrate container that runs before the server. App Runner can't do that, and Graviton is about 20% cheaper. |
| Network | VPC with 2 AZs: public subnets for the load balancer and tasks (public IP, inbound only from the load balancer), isolated subnets for RDS. No NAT gateway. | A NAT gateway costs about $35 a month, more than everything else. Tasks reach SES, ECR and Secrets Manager over the internet through TLS. |
| Database | RDS PostgreSQL 16, `db.t4g.micro`, 20 GB gp3, encrypted, single AZ, 30-day backups, deletion protection, TLS required | Cheapest that meets section 5.8. Multi-AZ doubles the cost; turn it on when there are paying customers. |
| Web pages | Served by the API with `@fastify/static` | One origin: no CORS, and the session cookie just works. One less service. |
| Email | SES through its API, using the task's IAM role | No SMTP password to store. The SMTP mailer stays for local development. |
| Rate limits | In-memory store, with exactly 1 task | Correct with a single task. A shared store (Redis) comes when a second task is needed; this is recorded in the README. |
| Infrastructure as code | AWS CDK in TypeScript, package `infra/` | Same language as the rest of the project (spec decision: "TypeScript throughout"). Tested with CDK assertions. |
| Region | `eu-central-1` by default, configurable | Spec default is EU. |
| Account | The owner's personal AWS account. Never the employer's. | This is a personal project. |
| Cost guard | AWS Budgets alert at $80 a month, sent to the owner's email | A personal account needs a tripwire. |

## Global Constraints

- Node 22 LTS, TypeScript `strict: true`, ES modules, pnpm 9 workspaces. No hand-written JavaScript files.
- **The repo is public.** Commit no AWS account ID, domain, email address, ARN or secret. These come from CDK context or environment variables at deploy time. `infra/cdk.context.json` and `infra/cdk.out/` are git-ignored.
- The running server must never receive the database owner's credentials (plan 1, final review). Only the migrate container gets them.
- Data is encrypted in transit and at rest: HTTPS at the load balancer, TLS to RDS, encrypted RDS storage. RDS backups are kept for 30 days (spec 5.8).
- Local development keeps working exactly as the README "Run locally" section describes (Mailpit, `DATABASE_URL`, `.env`).
- Cost at the default sizes stays under about $60 a month. The README states the estimate.

## Review Focus

1. **Behind the load balancer, the server must see the client's real IP, and a client must not be able to fake it.** Otherwise every user shares one sign-in rate limit, or an attacker sends a made-up `X-Forwarded-For` to dodge it. `TRUST_PROXY` is a hop count, not `true`: with `true`, Fastify takes the leftmost address, which the client controls. The load balancer appends the address it saw, so 1 hop is right. Pinned by tests in Task 1 (with 1 hop, a client-supplied `X-Forwarded-For: 6.6.6.6, 203.0.113.7` gives `req.ip` = `203.0.113.7`) and by the image smoke test in Task 5.
2. **Refreshing a deep link must show the page, not a 404 or JSON.** This covers `/app/members`, and `/join?token=…` opened from an email. Unknown `/api/*` paths must still return a JSON 404. Pinned in Task 3.
3. **The security headers must not break the app.** The brand palette is written into a `<style>` element at runtime, and the prototype loads Google Fonts and Material Symbols. The CSP must allow exactly these and nothing else. Pinned in Task 3 (header test) and Task 5 (smoke test loads the page and checks the headers).
4. **No secret ever appears in plain text.** That covers the task definition's environment, the image, logs and the repo. Pinned in Task 6 (template assertions: passwords only as `Secrets`, owner credentials only on the migrate container) and Task 5 (`docker history` and image grep in the smoke test).
5. **A failed deploy must not take the site down.** A crash-looping new task must roll back to the old one, and a failing migration must stop the new server from starting. Pinned in Task 6 (deployment circuit breaker with rollback; the server container depends on the migrate container with condition `SUCCESS`).

---

### Task 1: Production configuration and lifecycle in the API

**Files:**
- Modify: `apps/api/src/config.ts`, `apps/api/src/server.ts`, `apps/api/src/app.ts`, `apps/api/src/db/client.ts`, `.env.example`
- Test: `apps/api/test/config.test.ts`, `apps/api/test/proxy.test.ts`

**Interfaces:**
- **Database connection settings.** Config accepts either `DATABASE_URL`, or the parts `DB_HOST`, `DB_PORT` (default 5432), `DB_NAME`, `DB_USER` and `DB_PASSWORD`. It builds the URL, URL-encoding the user and password. If both forms are present, `DATABASE_URL` wins. If neither is complete, it fails with a message naming the missing keys.
- **New settings:**
  - `DB_SSL`: `disable | require`, default `disable`. With `require`, `createDb(url, { ssl: 'require' })` connects over TLS.
  - `TRUST_PROXY`: a whole number of trusted proxy hops, default `0`. It is passed to Fastify's `trustProxy` as that number (0 means off). Never `true`.
  - `MAIL_TRANSPORT`: `smtp | ses`, default `smtp`. `SMTP_URL` is required only when it is `smtp`.
  - `AWS_REGION`: required when `MAIL_TRANSPORT=ses`.
  - `WEB_DIST`: optional; used by Task 3.
- `Config` gains `dbSsl`, `trustProxy`, `mailTransport`, `awsRegion?` and `webDist?`.
- `createDb(url: string, opts?: { ssl?: 'require' }): Db`.
- **`server.ts`:**
  - On `SIGTERM`/`SIGINT` it calls `app.close()`, then closes the database client, then exits with code 0.
  - A second signal exits immediately.
  - The shutdown waits at most 10 seconds.

- [ ] **Step 1: Write the failing tests**
  ```ts
  it('builds DATABASE_URL from DB_* parts, encoding the password', () => {
    const c = parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: 'db.example', DB_NAME: 'skillcheck', DB_USER: 'skillcheck_app', DB_PASSWORD: 'p@ss/w:rd' });
    expect(c.databaseUrl).toBe('postgres://skillcheck_app:p%40ss%2Fw%3Ard@db.example:5432/skillcheck');
  });
  it('names the missing DB_* keys', () => expect(() => parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: 'h' })).toThrow(/DB_NAME.*DB_USER.*DB_PASSWORD/));
  it('requires SMTP_URL only for smtp, AWS_REGION only for ses', () => { /* ses without SMTP_URL ok; ses without AWS_REGION throws */ });
  it('rejects TRUST_PROXY values that are not a whole number', () => expect(() => parseConfig({ ...base, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/));
  it('with 1 trusted hop, req.ip is the address the proxy added, not one the client supplied', async () => {
    /* app with trustProxy 1 and a test route returning req.ip; inject with remoteAddress '10.0.0.5' and header x-forwarded-for '6.6.6.6, 203.0.113.7' → '203.0.113.7' */
  });
  it('without TRUST_PROXY X-Forwarded-For is ignored', async () => { /* → '10.0.0.5' */ });
  ```
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test config proxy`. Expected: FAIL.
- [ ] **Step 3:** Implement the settings and the shutdown handling. Add the new keys to `.env.example`, with comments marking them production-only. Leave the local values unchanged.
- [ ] **Step 4:** Run the whole api suite and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): production config, TLS to the database, trusted proxy and graceful shutdown`.

### Task 2: Sending email through Amazon SES

**Files:**
- Modify: `apps/api/src/email/mailer.ts`, `apps/api/src/server.ts`, `apps/api/package.json`
- Test: `apps/api/test/mailer.test.ts`

**Interfaces:**
- `SesMailer implements Mailer`:
  - Constructor: `constructor(client: SESv2Client, from: string)`.
  - `send` issues one `SendEmailCommand` with the `Simple` content type: subject, text, and html when present, in UTF-8.
- `createMailer(config: Config): Mailer` returns `SmtpMailer` or `SesMailer` according to `mailTransport`. `server.ts` uses it.
- The SES client uses the default credential chain (the task role in ECS) and `config.awsRegion`.

- [ ] **Step 1: Write the failing tests.** Use a stub client that records the commands sent; no network.
  ```ts
  it('sends one SES email with subject, text and html', async () => { /* expect input.FromEmailAddress, Destination.ToAddresses == [to], Content.Simple.Subject.Data, Body.Text.Data, Body.Html.Data, Charset 'UTF-8' */ });
  it('omits Html when the mail has no html', async () => {});
  it('createMailer picks SES for MAIL_TRANSPORT=ses', () => {});
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement with `@aws-sdk/client-sesv2`. **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): send email through Amazon SES in production`.

### Task 3: Serving the web app, with security headers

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
  - Check the Google Fonts and Material Symbols URLs `apps/web/index.html` actually uses, and allow exactly those hosts.

- [ ] **Step 1: Write the failing tests.** Build an app with `webDist` pointing at a temporary folder containing `index.html` and `assets/app-abc123.js`.
  ```ts
  it('serves index.html for deep links like /app/members and /join?token=x', async () => { /* 200, text/html, body contains the marker */ });
  it('keeps JSON 404 for unknown /api paths', async () => { /* GET /api/nope → 404 { error: 'Not found' } */ });
  it('caches hashed assets for a year and index.html never', async () => {});
  it('sends the CSP and other security headers on pages and API responses', async () => { /* content-security-policy contains "default-src 'self'" and "frame-ancestors 'none'"; strict-transport-security present */ });
  it('without WEB_DIST nothing is served at /', async () => { /* 404 */ });
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the whole api suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): serve the web app with page fallback and security headers`.

### Task 4: Production build

**Files:**
- Create: `apps/api/build.ts`, `apps/api/src/migrate.ts`
- Modify: `apps/api/src/db/provision.ts`, `apps/api/src/db/setup.ts`, `apps/api/package.json`, root `package.json`

**Interfaces:**
- **`provisionDatabase` paths.** `provisionDatabase(adminDb, appPassword, paths?: { migrationsFolder: string; rlsSqlPath: string })`. The defaults are the current source paths, so `db:setup` and the tests don't change.
- **`src/migrate.ts`** is the production migrate entry point:
  - Admin connection: `DB_ADMIN_USER` and `DB_ADMIN_PASSWORD`, together with `DB_HOST`, `DB_PORT`, `DB_NAME` and `DB_SSL`, built the same way as in Task 1.
  - App role password: from `DB_PASSWORD`.
  - It calls `provisionDatabase` with the paths next to the bundle (`dist/drizzle`, `dist/rls.sql`), logs `Database ready.`, and exits 0. On error it logs the message (never the password) and exits 1.
- **`build.ts`** uses esbuild to bundle `src/server.ts` and `src/migrate.ts` into `dist/server.js` and `dist/migrate.js`:
  - format esm, platform node, target node22;
  - `@node-rs/argon2` and `@aws-sdk/*` stay external;
  - a banner provides `createRequire` for CommonJS dependencies;
  - it copies `drizzle/` to `dist/drizzle` and `src/db/rls.sql` to `dist/rls.sql`.
- **Scripts:**
  - `apps/api`: `build` runs `tsx build.ts`; `start` becomes `node dist/server.js`.
  - Root: `build` runs `pnpm --filter @skillcheck/web build && pnpm --filter @skillcheck/api build`.
  - `tsx` moves to devDependencies.

- [ ] **Step 1: Write the failing test** `apps/api/test/build.test.ts`. It runs the build into a temporary out dir, then:
  ```ts
  it('bundles server and migrate with the migrations next to them', () => { /* dist/server.js, dist/migrate.js, dist/rls.sql, dist/drizzle/meta/_journal.json exist */ });
  it('the bundled migrate provisions a fresh database', async () => { /* Testcontainers Postgres; run `node dist/migrate.js` with DB_* env; exit code 0; skillcheck_app can log in with DB_PASSWORD; memberships has RLS forced */ });
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `pnpm build`, then the api suite. Expected: PASS.
- [ ] **Step 5:** Commit `build: bundle the API and the migrate entry for production`.

### Task 5: Docker image, with a smoke test in CI

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `scripts/smoke-image.sh`
- Modify: `.github/workflows/ci.yml`, `.gitignore`

**Interfaces:**
- **Multi-stage Dockerfile.**
  - **Build stage:** `node:22-bookworm-slim`. Runs `corepack enable`, `pnpm install --frozen-lockfile`, then `pnpm build`.
  - **Runtime stage:** `node:22-bookworm-slim` with `NODE_ENV=production`:
    - only the production dependencies the API needs (`pnpm --filter @skillcheck/api deploy --prod /out`, or equivalent);
    - `apps/api/dist` and `apps/web/dist`;
    - `ENV WEB_DIST=/app/web`, `USER node`, `EXPOSE 3000`, `CMD ["node", "dist/server.js"]`.
  - The migrate container runs the same image with the command `node dist/migrate.js`.
- `.dockerignore` excludes `node_modules`, `.git`, `.env*` (except `.env.example`), `.superpowers`, `.claude`, `infra/cdk.out`, `coverage` and the test folders.
- **`scripts/smoke-image.sh`** builds the image (local platform) and checks it end to end:
  1. Starts Postgres 16 in a container on a private Docker network.
  2. Runs the image with the migrate command (the `DB_*` and `DB_ADMIN_*` values).
  3. Runs the image as the server, with `MAIL_TRANSPORT=smtp` pointed at a throwaway Mailpit container and `TRUST_PROXY=1`.
  4. Then checks:
     - `GET /api/health` returns 200;
     - `GET /app/members` returns HTML with a `content-security-policy` header;
     - `GET /api/nope` returns a JSON 404;
     - `POST /api/auth/signup` returns 201;
     - the image has no `.env` file and no `change-me` string (`docker run --rm <img> sh -c 'grep -r change-me /app || true'` is empty).
  5. Removes everything it started, even when a check fails (`trap`).
- **CI:** a second job, `image`, runs `scripts/smoke-image.sh` on ubuntu-latest after `build-and-test`.

- [ ] **Step 1:** Write `scripts/smoke-image.sh` first, and run it to see it fail (no Dockerfile).
- [ ] **Step 2:** Write the `Dockerfile` and `.dockerignore`. Run the smoke script until it passes. Report the image size (target: under 250 MB).
- [ ] **Step 3:** Add the CI job.
- [ ] **Step 4:** Commit `build: production Docker image with an end-to-end smoke test`.

### Task 6: AWS infrastructure with CDK

**Files:**
- Create: `infra/package.json` (name `@skillcheck/infra`), `infra/tsconfig.json`, `infra/cdk.json`, `infra/bin/skillcheck.ts`, `infra/lib/base-stack.ts`, `infra/lib/app-stack.ts`, `infra/test/app-stack.test.ts`
- Modify: `.gitignore` (adds `infra/cdk.out/` and `infra/cdk.context.json`), `pnpm-workspace.yaml` (adds `infra`)

**Interfaces:**
- **Context values,** passed at deploy time and never committed:
  - required: `domainName` (e.g. `skillcheck.example.com`), `hostedZoneId`, `hostedZoneName`, `alertEmail`, `imageTag`. The zone is imported with `HostedZone.fromHostedZoneAttributes`, so no AWS lookup runs at synth time;
  - optional: `region` (default `eu-central-1`).
  - The account comes from `CDK_DEFAULT_ACCOUNT`.
- **`SkillCheck-Base` stack:** an ECR repository `skillcheck` with scan on push, immutable tags, and a lifecycle rule keeping the last 20 images. Deployed first, because the app stack needs an image in it.
- **`SkillCheck-App` stack:**
  - **Network:**
    - VPC with 2 AZs: `PUBLIC` and `PRIVATE_ISOLATED` subnets, no NAT gateway.
    - Security groups: the load balancer allows 80 and 443 from anywhere. The service allows 3000 only from the load balancer's group. The database allows 5432 only from the service's group.
  - **Database:**
    - RDS PostgreSQL 16, `t4g.micro`, 20 GB gp3, `storageEncrypted`, not publicly accessible, isolated subnets.
    - `backupRetention` 30 days, `deletionProtection`, `removalPolicy: SNAPSHOT`.
    - Parameter group with `rds.force_ssl=1`.
    - Generated owner secret (user `postgres`), database name `skillcheck`.
  - **Secrets:** generated in Secrets Manager:
    - `skillcheck/app-db-password`: 32 characters, no punctuation;
    - `skillcheck/session-secret`: 64 characters.
  - **Certificate and DNS:** an ACM certificate for `domainName`, DNS-validated in the hosted zone, and a Route 53 alias record to the load balancer.
  - **SES:** an email identity for the domain, with Easy DKIM records written to the zone.
  - **Load balancer:** HTTPS 443 with the certificate, and HTTP 80 redirecting to 443. The target group health check is `/api/health`, with a 30-second deregistration delay.
  - **ECS:** cluster plus a Fargate service:
    - task size 256 CPU / 512 MB, `ARM64`, `desiredCount: 1`;
    - public subnets with `assignPublicIp`;
    - deployment circuit breaker with `rollback: true`;
    - `minHealthyPercent: 100`, `maxHealthyPercent: 200`.
  - **Task definition:** two containers from `repo:imageTag`.
    - **`migrate`** is `essential: false`, with the command `node dist/migrate.js`. Its secrets are `DB_ADMIN_USER` and `DB_ADMIN_PASSWORD` (from the RDS owner secret) and `DB_PASSWORD` (from the app password secret). Its environment is `DB_HOST`, `DB_PORT`, `DB_NAME=skillcheck` and `DB_SSL=require`.
    - **`web`** is essential and depends on `migrate` with condition `SUCCESS`. Port 3000.
      - Secrets: `DB_PASSWORD` and `SESSION_SECRET`.
      - Environment:
        - database: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER=skillcheck_app`, `DB_SSL=require`;
        - app: `APP_URL=https://<domainName>`, `TRUST_PROXY=1`, `WEB_DIST=/app/web`;
        - email: `MAIL_TRANSPORT=ses`, `MAIL_FROM=SkillCheck <no-reply@<domainName>>`, `AWS_REGION`.
  - **Permissions:** the task role gets `ses:SendEmail` on the domain identity only.
  - **Logs:** both containers log to CloudWatch with 30-day retention.
  - **Budget:** an AWS Budget of $80 a month, emailing `alertEmail` at 80% actual and 100% forecast.
  - **Outputs:** the site URL, the cluster and service names, and the log group name.

- [ ] **Step 1: Write the failing tests.** Use `Template.fromStack` with fixed test context (`example.com` values only):
  ```ts
  it('database is encrypted, private, protected and keeps 30 days of backups', () => { /* AWS::RDS::DBInstance StorageEncrypted true, PubliclyAccessible false, DeletionProtection true, BackupRetentionPeriod 30, Engine postgres, EngineVersion starts with '16' */ });
  it('has no NAT gateway', () => template.resourceCountIs('AWS::EC2::NatGateway', 0));
  it('service accepts traffic only from the load balancer, database only from the service', () => {});
  it('HTTPS listener with the certificate, HTTP redirects to HTTPS', () => {});
  it('passwords reach containers only as Secrets, owner credentials only in migrate', () => {
    /* no Environment entry whose Name matches /PASSWORD|SECRET/; web container Secrets names == [DB_PASSWORD, SESSION_SECRET]; migrate Secrets include DB_ADMIN_PASSWORD; web has none of DB_ADMIN_* */
  });
  it('web starts only after migrate succeeds; failed deployments roll back', () => { /* DependsOn [{ ContainerName: 'migrate', Condition: 'SUCCESS' }]; DeploymentCircuitBreaker { Enable: true, Rollback: true } */ });
  it('SES permission is limited to the domain identity', () => {});
  it('logs are kept 30 days and a monthly budget alert exists', () => {});
  ```
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/infra test`. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `pnpm typecheck && pnpm test`. Also run `pnpm --filter @skillcheck/infra exec cdk synth` with test context, which must succeed without AWS credentials. Expected: PASS.
- [ ] **Step 5:** Commit `feat(infra): AWS CDK stacks for the database, container service, HTTPS and email`.

### Task 7: The deploy command and README "Deploy to AWS"

**Files:**
- Create: `scripts/deploy.sh`
- Modify: `README.md` (a new "Deploy to AWS" section after "Run locally"; nothing else touched)

**Interfaces:**
- **`scripts/deploy.sh`** reads `SKILLCHECK_DOMAIN`, `SKILLCHECK_ZONE_ID`, `SKILLCHECK_ZONE_NAME`, `SKILLCHECK_ALERT_EMAIL` and optionally `AWS_REGION` and `AWS_PROFILE`. It refuses to run without them, and prints which are missing. Then it:
  1. Deploys `SkillCheck-Base`.
  2. Logs Docker in to ECR.
  3. Builds and pushes `linux/arm64` with `docker buildx`, tagged with the short git SHA. It refuses if the working tree has uncommitted changes.
  4. Runs `cdk deploy SkillCheck-App` with the context values and `--require-approval broadening`.
  5. Waits for the service to be stable.
  6. Prints the site URL and the command to tail the logs.
- **README "Deploy to AWS"** gives numbered steps:
  1. **Prerequisites:** a personal AWS account (not an employer's), the AWS CLI configured with a profile, Docker with buildx, Node 22 + corepack, and a domain whose DNS is in a Route 53 hosted zone.
  2. **One-time setup:**
     - `cdk bootstrap`;
     - request SES production access (new accounts can only email verified addresses);
     - choose the region.
  3. **First deploy:** export the variables, then run `scripts/deploy.sh`. Explain what happens: the certificate validates, the database is created, the migrate container prepares it, and the site comes up. It takes about 20 minutes.
  4. **Check it works:** open `https://<domain>/signup`, sign up, and receive the verification email.
  5. **Every later deploy:** commit, then run `scripts/deploy.sh`. Migrations must stay compatible with the running version, because the old task serves while the new one migrates.
  6. **Logs:** `aws logs tail <group> --follow`.
  7. **Rollback:** redeploy an earlier commit. Failed deployments roll back by themselves.
  8. **Costs:** an estimate table for the default sizes, and what is deliberately left out (Multi-AZ, NAT gateway, a second task) and when to add each.
  9. **Tearing down:**
     - `cdk destroy`;
     - the database keeps a final snapshot; disable deletion protection first;
     - delete the snapshot and the ECR images if you want zero cost.
- **Limits stated plainly:** one task (the rate-limit store is in memory), single-AZ database, and no error monitoring yet.

- [ ] **Step 1:** Write `scripts/deploy.sh`. Run `bash -n scripts/deploy.sh` and `shellcheck scripts/deploy.sh` if available. Check the refusal paths: missing variables, and a dirty tree.
- [ ] **Step 2:** Write the README section, then check every command and variable name in it against the scripts and `infra/bin/skillcheck.ts`.
- [ ] **Step 3:** Commit `docs: deploy to AWS with one command`.

---

## Done means

- `pnpm typecheck && pnpm test` pass locally and in CI, including the infra assertions.
- `scripts/smoke-image.sh` passes in CI. The image starts, migrates a fresh database, serves the web app and the API with security headers, and signs a user up.
- `cdk synth` succeeds with test context and no AWS credentials.
- The README lets the owner deploy from a clean machine to their own AWS account.
- **First real deploy.** Done by the owner, because it needs their AWS account and domain; the controller cannot do it. `scripts/deploy.sh` succeeds. `https://<domain>/signup` works over HTTPS. The verification email arrives from SES (after production access). Inviting a colleague works. A request with a made-up `X-Forwarded-For` is still rate-limited by its real address (Review Focus 1).
