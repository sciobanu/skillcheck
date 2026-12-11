# Vettora

Vettora runs timed, auto-scored assessments for job candidates, in a Material Design style. Admins create projects, upload a question file, assign candidates and review the results. Candidates take a timed quiz with a visible countdown.

Vettora was called SkillCheck while it was a prototype. The repository, the code packages (`@skillcheck/*`) and the cloud resources keep that name; only what users see is called Vettora.

This repository holds two things:

1. **[The prototype](#the-prototype)** (`index.html`). The complete experience in a single page that runs in the browser, with no server. Use it to try Vettora today.
2. **[The hosted version](#the-hosted-version-in-development)** (`apps/`, `packages/`). A web app with a server and a database, for many companies at once. Release 1 is built: accounts, teams, projects with question files, candidates and invitations, taking an assessment and previewing it as a candidate, reviewing the results, branding, data retention and placeholder legal pages.

---

# The prototype

All data is kept in the browser's local storage.

> **Prototype only.** Do not use it with real candidates. See [Limitations](#limitations).

## Features

**Admins**
- Projects, each with one assessment uploaded as a JSON file, its candidates and their evaluations.
- An evaluations list with score, provisional result, decision, time spent and activity, plus search, filters and sorting.
- Side-by-side comparison of 2-3 candidates, and a blind-review mode that hides names.
- An evaluation detail page with threshold checks, time per section, the full answers, when each question was first answered and how often it was changed, and the activity log (left the page, copy, paste).
- An Advance / Hold / Reject decision with notes.
- Downloads: evaluation report as PDF, evaluations list as CSV, assessment as JSON.
- Question statistics: % correct, how often each option was picked, and flags for broken, too-hard or too-easy questions.
- Edit a single question in the app.
- Preview the quiz as a candidate. Nothing is saved.
- Users: create accounts, import candidates from CSV, give extra time (+25 %, +50 %, +100 %).
- Settings: organisation name, brand colour (the whole palette is derived from it, light and dark), logo and privacy notice.
- Duplicate and archive projects.

**Candidates**
- Branded home page, welcome message per project, untimed practice question, privacy consent.
- Total and per-section countdowns. A section moves on by itself when its time ends, and the quiz is submitted automatically when the total time ends, even if the page was closed.
- Question navigator, flags to come back to a question, warnings at 5 and 1 minute left, keys 1-9 to choose an option, larger-text toggle.

## Run the prototype

Requirements: a modern browser and an internet connection (Google Fonts and the jsPDF library load from CDNs).

```bash
git clone https://github.com/sciobanu/skillcheck.git
cd skillcheck
python3 -m http.server 8000
```

Open http://localhost:8000.

Serving the folder over HTTP matters: opened directly from disk (`file://`), the browser blocks loading the PDF fonts, and PDF reports fall back to a basic font that can't print letters such as ș or ț.

## Demo accounts

| Username | Password | Role |
|---|---|---|
| `admin` | `admin123` | Admin |
| `maria.lopez` | `demo123` | Candidate, two assessments not started, +25 % extra time |
| `james.carter` | `demo123` | Candidate, already submitted |
| `priya.nair` | `demo123` | Candidate, already submitted, marked "Advance" |

**Reset demo data** on the sign-in page or under Settings deletes everything in this browser and restores these accounts.

Sign-in is kept per browser tab, while the data is shared between tabs. Sign in as `admin` in one tab and as a candidate in another to see results arrive.

## How to test it

### Admin
1. Sign in as `admin`.
2. **Settings**: choose a brand colour, upload a logo, change the organisation name, then save.
3. **Projects › Customer support associate**:
   - **Evaluations**: search, filter, sort by column, switch on Blind review, tick 2-3 candidates and press **Compare**.
   - Open a candidate: record a decision with a note, then press **Download PDF**. Back on the list, press **Download CSV**.
   - **Question statistics**: % correct and flags per question.
   - **Assessment**: expand the questions, press **Edit** on one, press **Download JSON**.
4. Press **Preview test** and go through the quiz. **Skip to next section** speeds it up.
5. **Users**: create a user, or press **Import CSV** (see [Importing candidates](#importing-candidates)).
6. **New project**: upload a question file, for example [`examples/backend-developer-screening.json`](examples/backend-developer-screening.json), then assign candidates on the **Candidates** tab.

### Candidate
1. Sign in as `maria.lopez` and start **Customer support associate**.
2. Answer the practice question, tick the privacy notice and press **Begin assessment**.
3. Use the numbered buttons and flags, and press 1-9 inside a question to choose an option.
4. Switch to another browser tab and come back. Admins see it under **Activity**.
5. Press **Next section** and **Submit**, or let the timers run out to see the automatic move to the next section and the automatic submission.
6. **Backend developer** shows code blocks, a random draw of questions from a pool, and shuffled options.

## Question files

An assessment is one JSON object:

```json
{
  "title": "Backend Developer - Screening",
  "totalTimeMinutes": 8,
  "shuffleOptions": true,
  "candidateFields": [{"title": "Candidate name", "type": "TEXT", "required": true}],
  "sections": [
    {
      "id": "A", "title": "Code reading", "timeLimitMinutes": 3, "pickQuestions": 1,
      "questions": [
        {"id": "A1", "title": "What is the value of y?", "code": "const xs = [3, 1, 2];\nconst y = [...xs].sort()[2] - xs[0];",
         "type": "RADIO", "options": ["0", "1", "2", "-1"], "correctAnswers": ["0"], "points": 2}
      ]
    }
  ],
  "hrOnly": {"provisionalMinimumTotal": 2, "limitations": "Pilot before use."}
}
```

The main points of the format:
- `type` is `RADIO` (one correct answer) or `CHECKBOX` (select all that apply). A question scores only when the selection matches `correctAnswers` exactly. There is no partial credit.
- `code` (optional) is shown in a monospace block that keeps indentation.
- `pickQuestions` (optional, per section) gives each candidate that many questions drawn at random. All questions in that section must have the same points.
- `shuffleQuestions` and `shuffleOptions` (optional) shuffle the order for each candidate.
- `hrOnly` holds thresholds that only admins see: minimum total, minimum per section, questions that must be correct, and an early-versus-late concentration check.

The complete specification is in [`assessment-generator-prompt.md`](assessment-generator-prompt.md). A full example is in [`examples/`](examples/).

## Generating a question file with an LLM

[`assessment-generator-prompt.md`](assessment-generator-prompt.md) is a prompt for an LLM chat assistant. Paste it as the first message, or as the system prompt. The assistant then:

1. **Interviews** you, one question at a time: the role, the skills to test, time, difficulty, question format and scoring rules. It ends with a blueprint for you to approve.
2. **Builds** the JSON in the strict format.
3. **Reviews** every question with you, one by one. Reply `approve`, `reveal` (show the correct answer), `alternatives`, `change: <instructions>` or `remove`.
4. **Verifies** the file, using the Python checker included in the prompt, until it reports `COMPATIBLE`.

You can also run the checker yourself. Copy the Python block from the prompt's "Phase 4" into `check.py` and run:

```bash
python3 check.py my_assessment.json
```

## Importing candidates

**Users › Import CSV** accepts a comma- or semicolon-separated file with a header row:

```csv
name;username;password;projects;extra time
Alex Morgan;;;Backend developer;25
Sam Rivera;sam.rivera;;Customer support associate|Backend developer;
```

- Only `name` is required. Missing usernames and passwords are generated.
- `projects` lists project names separated by `|`.
- `extra time` is 25, 50 or 100.
- You see a preview before anything is created. Afterwards you get the sign-in details to copy or download.

## Limitations

This is a prototype, not a product:
- **No server.** Data lives in one browser's local storage. Candidates on another computer can't see projects created on yours, and clearing the browser data deletes everything.
- **No real security.** Passwords are stored in plain text, and correct answers are in the page, so a technical candidate could read them.
- The activity log records leaving the page, copying and pasting. It can't prove or prevent cheating, and leaving the page can have innocent reasons.
- The thresholds are provisional. Pilot an assessment before using its results in hiring decisions.

---

# The hosted version (in development)

The hosted version turns the prototype into a web app that many companies can use at the same time, each in its own workspace. The design is in [`docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md`](docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md).

## What works so far

- **Accounts:** sign up (this creates your company's workspace), verify your email, sign in, sign out, reset a forgotten password.
- **Teams:** invite colleagues by email; they join your organization. Members can belong to several organizations and switch between them. Each member has a role: the **Owner** (who signed up) can do everything, and alone can delete the organization and hand over ownership (the previous owner becomes an Admin); **Admins** edit the settings and remove or change the role of Admins and Members, never the owner; **Members** work with projects, candidates and evaluations, can invite colleagues as Members only and can leave.
- **Projects:** create, edit and duplicate projects, or start from one of two templates. Each project has a state: Draft until it has a question file, then Ready; an Owner or Admin activates it to invite candidates, and can suspend (candidates see the test is paused; links get the paused time back on resume), archive (links close, results stay readable) or delete it (restorable for 30 days, then erased). A test already started can always be finished. Upload a question file (it is checked before it is saved, and every problem is listed), read the questions and answers, edit a question, and download the file again.
- **Candidates:** add candidates with optional extra time, invite them to projects by email with a personal link, copy a candidate's link from their row, and download the list (search and filter applied) as a CSV file. The monthly free cap is counted. The link opens the assessment.
- **Taking an assessment:** candidates open their link, read the rules, try a practice question, agree to the privacy notice and begin. The server owns the timer: answers are saved as they are given, kept on the device while offline and sent when the connection is back, sections and the whole test close on time, and the candidate sees a thank-you page at the end. Admins see "In progress" and the score on the Candidates page and can allow a retake.
- **Preview test:** from a project with a question file, admins walk through the same intro and test in memory, with a skip button and a result at the end. Nothing is saved and no candidate is counted.
- **Reviewing:** each project has an Evaluations tab with the score, result, decision, time spent and activity of every invited candidate, with search, filters, sorting and a CSV download. The detail page shows the threshold checks, the time per section, every answer and the activity log, and takes an Advance / Hold / Reject decision with notes ("Last saved … by …"). The report downloads as a PDF made in the browser. The Candidates page shows each candidate's status at a glance (In progress, To review with the score, Advanced, and so on), and members get an email when a candidate submits (each can switch it off in Settings).
- **Branding:** the owner or an admin sets the organization name, a logo (PNG, JPEG or WebP up to 200 KB), a colour and the privacy notice candidates agree to. The brand shows on the candidate pages, the invitation emails and the PDF reports.
- **Retention and deletion:** candidate data is deleted automatically when nothing happened for the months the owner or an admin chose (default 6, 1 to 24), every candidate can be erased by email address, and the owner can delete the whole organization. Sign-up asks the company to accept the data-processing agreement.
- **Legal pages:** privacy policy, terms of service, data-processing agreement and sub-processors, on the public site and in the app (`/legal/...`). They are **placeholders**: each page says so, and the legal entity, country and contact address are in brackets.
- **Privacy:** each company's data is kept apart twice, by the server and by the database itself (PostgreSQL row-level security). Passwords are stored as argon2 hashes.
- **The assessment engine:** reading and checking question files, random question draws, the server-side timer and scoring all exist as a tested library (`packages/engine`), with the same rules as the prototype. The candidate pages and the server use them.

## Run locally

Requirements: Node 22, pnpm (run `corepack enable` once; the version is pinned in `package.json`) and Docker.

```bash
git clone https://github.com/sciobanu/skillcheck.git
cd skillcheck
cp .env.example .env     # then set SESSION_SECRET and KEY_SECRET in .env (see below)
docker compose up -d     # PostgreSQL and Mailpit
pnpm install
pnpm --filter @skillcheck/api db:setup
```

Set `SESSION_SECRET` and `KEY_SECRET` in `.env` to two different random strings of 32 or more characters, for example the output of `openssl rand -base64 48` (run it twice). `SESSION_SECRET` signs the sign-in cookie; `KEY_SECRET` signs candidate and invitation links and encrypts authenticator secrets. The API refuses to start with the placeholder values from `.env.example` or with the same value for both.

Then start the API and the web app, each in its own terminal, and leave both running:

```bash
pnpm --filter @skillcheck/api dev    # API on http://localhost:3000
pnpm --filter @skillcheck/web dev    # web app on http://localhost:5173
```

Open http://localhost:5173 and sign up (the app starts at `/app`; signed out, it sends you to sign in). No real email is sent: Mailpit catches all outgoing mail (verification and invitation links) at http://localhost:8025. The API health check is `curl localhost:3000/api/health`.

To stop: press Ctrl+C in both terminals, then run `docker compose down` (add `-v` to delete the local database).

The prototype's demo accounts don't exist here; create your own by signing up.

The public landing page is a separate static site, built apart from the app and prerendered, so it has its content without JavaScript. To look at it locally:

```bash
VITE_APP_URL=http://localhost:5173 VITE_SITE_URL=http://localhost:4173 \
  pnpm --filter @skillcheck/web build:site                             # to apps/web/dist-site
pnpm --filter @skillcheck/web exec vite preview --config vite.site.config.ts   # http://localhost:4173
```

Its "Sign up free" and "Sign in" buttons open the app at `VITE_APP_URL`; `VITE_SITE_URL` is the site's own address for the canonical link, the Open Graph tags, `robots.txt` and `sitemap.xml`. The build refuses to run without both, so a published page never points to localhost; only the Vite dev server and preview fall back to `http://localhost:5173` and `http://localhost:4173`.

## Run the end-to-end test

One Playwright test walks the whole journey in a real browser: a company signs up and verifies its email, copies the Customer support template, invites a candidate, the candidate takes the test from the emailed link and submits, and the admin advances her from the Evaluations tab. Docker must be running (it starts its own PostgreSQL); the first time, install the browser:

```bash
pnpm --filter @skillcheck/e2e exec playwright install chromium
pnpm e2e      # builds the web app, then runs apps/e2e on http://localhost:4310
```

The test server (`apps/e2e/server.ts`) keeps emails in memory and shows the latest one to an address at `/__e2e/mail?to=...`; that route exists only in the test server. A failed run leaves its trace in `apps/e2e/test-results`.

## Platform admin

A platform admin is the Vettora operator. In the app they get a **Platform** page that lists every company with this month's usage (candidates started and invitation emails) and can reset one company's counts for the current month to zero. It shows no candidates, projects or answers. Company admins never see it.

A signed-in user is a platform admin when their email is listed in the server setting `PLATFORM_ADMIN_EMAILS` (comma-separated, case does not matter) and they have verified it. The list is set only in the deploy settings, never in the app: `PLATFORM_ADMIN_EMAILS` in `.env` locally, `SKILLCHECK_PLATFORM_ADMINS` for `scripts/deploy.sh` (for example `SKILLCHECK_PLATFORM_ADMINS=ops@example.test`). Create and verify the account with the listed email yourself, before or right after listing it. Adding or removing one needs a redeploy. Every reset is written to the server log with the platform admin, the company, the month and the counts before the reset.

Two-step sign-in is not there yet, so give this account a strong password that you use nowhere else.

## Deploy to Google Cloud

One command puts the hosted version on Google Cloud: one Docker image on Cloud Run, PostgreSQL on Cloud SQL, and email through any SMTP provider or a Microsoft 365 mailbox, all in one EU region. The infrastructure is Terraform in `infra/`; `scripts/deploy.sh` ties it together.

There are two addresses:

- **The app** (sign-up, sign-in, the admin pages and the candidates' test links) runs on Cloud Run, at the run.app address or at `SKILLCHECK_DOMAIN`, for example `app.example.com`.
- **The landing page** is a static site on Firebase Hosting at `SKILLCHECK_SITE_DOMAIN`, for example `example.com`. It is optional: without that variable there is no landing page, and the app's own `/` opens the app.

### 1. Prerequisites

- A Google Cloud account with billing enabled (a personal one, not an employer's).
- The `gcloud` CLI, Terraform 1.9 or newer, Docker, and Node 22 with corepack.
- Optional: a domain name.
- For the landing page: Node 22 and pnpm (`corepack enable`), with `pnpm install` run once; the deploy builds it on your machine.

### 2. One-time setup

Replace the example values (`my-project`, `000000-000000-000000`, the bucket name) with your own.

```bash
gcloud auth login
gcloud auth application-default login

gcloud projects create my-project
gcloud billing projects link my-project --billing-account=000000-000000-000000

# The application-default login above ran before the project existed, so point
# it (and gcloud) at the project now.
gcloud config set project my-project
gcloud auth application-default set-quota-project my-project

gcloud storage buckets create gs://my-project-skillcheck-state \
  --project=my-project --location=EU --uniform-bucket-level-access
gcloud storage buckets update gs://my-project-skillcheck-state --versioning
```

The bucket holds the Terraform state; it stays private and versioned.

Choose an SMTP email provider (Brevo, for example), verify the sending address or domain there, and note its SMTP URL and the sender address. With Resend, verify the domain (its DKIM and `send` records go next to any existing mail records, which keep working), create an API key with sending access, and use `smtps://resend:<API key>@smtp.resend.com:465` as the SMTP URL. The sender address becomes `SKILLCHECK_MAIL_FROM`. For a first test you can use a Gmail account with an app password instead; that is for testing only, until you have a real provider and your own domain.

#### Sending from Microsoft 365 (Exchange Online)

Exchange Online no longer accepts password sign-ins over SMTP, so for a Microsoft 365 mailbox the app sends through Microsoft Graph instead, as the mailbox of `SKILLCHECK_MAIL_FROM` (Graph shows the mailbox's own display name; only the address is used). An administrator of the Microsoft 365 organization does this once:

1. In the Microsoft Entra admin center, **App registrations › New registration**: single tenant, no redirect URI. Note the **Directory (tenant) ID** and the **Application (client) ID**.
2. **Certificates & secrets › New client secret**. Copy its **Value** (not the Secret ID); it is shown once. Note when it expires: before then, create a new one and add it as described below.
3. Allow the app to send as the one mailbox and no other, in one of two ways. The PowerShell runs in Exchange Online PowerShell (`Connect-ExchangeOnline`).

   **RBAC for Applications (recommended; Microsoft replaced application access policies with it).** Do **not** add the Microsoft Graph `Mail.Send` permission in Entra and do not grant admin consent for it: a consented Entra grant covers every mailbox and bypasses the Exchange scope. If it was granted already, revoke the consent (**API permissions › Mail.Send › … › Revoke admin consent**, or **Enterprise applications › the app › Permissions**); removing it from the list of configured permissions is not enough. Then give the app the Exchange role, scoped to the mailbox. `<object id>` is the Object ID of the app under **Enterprise applications**, and the filter must match the mailbox's primary SMTP address:

   ```powershell
   New-ServicePrincipal -AppId <client id> -ObjectId <object id> -DisplayName "Vettora mail"
   New-ManagementScope -Name "Vettora sender" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'hello@example.test'"
   New-ManagementRoleAssignment -App <client id> -Role "Application Mail.Send" -CustomResourceScope "Vettora sender"
   Test-ServicePrincipalAuthorization -Identity <client id> -Resource hello@example.test
   ```

   The test should list the `Application Mail.Send` role with `InScope` True for the mailbox. It does not show Entra grants, so check in Entra that no consented `Mail.Send` remains.

   **Application access policy (the older way).** Here the app does get the Microsoft Graph **application** permission `Mail.Send` with **Grant admin consent**, and the policy restricts it to the members of a mail-enabled security group that holds only the sending mailbox:

   ```powershell
   New-ApplicationAccessPolicy -AppId <client id> -PolicyScopeGroupId vettora-senders@example.test -AccessRight RestrictAccess -Description "Vettora sends only as hello@example.test"
   Test-ApplicationAccessPolicy -Identity hello@example.test -AppId <client id>
   ```

   Permission changes can take up to about two hours to apply: until then a send fails with `ErrorAccessDenied` (403) in the server log, which is expected right after the setup.

Deploying with Microsoft 365 needs the two IDs as well. They are not secret, but keep them out of the repository:

```bash
export SKILLCHECK_MAIL_FROM='Vettora <hello@example.test>'
export SKILLCHECK_MS_TENANT_ID=<directory (tenant) id>
export SKILLCHECK_MS_CLIENT_ID=<application (client) id>
```

With these set, `scripts/deploy.sh` needs no SMTP URL; it stops instead until the client secret is in Secret Manager, which you add in your own terminal:

```bash
bash -c 'read -rsp "Client secret: " u && printf %s "$u" | gcloud secrets versions add skillcheck-ms-client-secret --project my-project --data-file=-'
```

**Switching a running deployment from SMTP**: do it in two steps. The first apply in `scripts/deploy.sh` changes the server's settings before the new image is rolled out, so a server still running a version without Microsoft Graph support would be left without `SMTP_URL` and fail to start. First deploy this version once without the `SKILLCHECK_MS_*` variables (it still sends through SMTP); then add the client secret and deploy again with them.

The server reads the secret when it starts, so after adding a new value run `scripts/deploy.sh` again (the sweep job reads it on its next run). Without the two variables, email goes through SMTP as below. Locally, the same works with `MS_TENANT_ID`, `MS_CLIENT_ID` and `MS_CLIENT_SECRET` in `.env` (all three, or none for `SMTP_URL`).

### 3. First deploy

```bash
export SKILLCHECK_PROJECT=my-project
export SKILLCHECK_BILLING_ACCOUNT=000000-000000-000000
export SKILLCHECK_STATE_BUCKET=my-project-skillcheck-state
export SKILLCHECK_MAIL_FROM='Vettora <no-reply@example.com>'
# optional: SKILLCHECK_REGION (default europe-west1), SKILLCHECK_DOMAIN (the app),
#           SKILLCHECK_SITE_DOMAIN (the landing page, see Custom domains below),
#           SKILLCHECK_PLATFORM_ADMINS (see Platform admin above),
#           SKILLCHECK_ALERT_EMAIL (see Background jobs and alerts below)
#           SKILLCHECK_MS_TENANT_ID, SKILLCHECK_MS_CLIENT_ID (see Sending from Microsoft 365 above)

scripts/deploy.sh
```

The script refuses to run with a missing variable or with uncommitted changes (the image is tagged with the commit). Then:

1. It turns on the Google APIs and creates the secrets. Terraform shows a plan and asks you to approve it (`SKILLCHECK_AUTO_APPROVE=1` skips the questions; without it there are two, one for each part of the apply).
2. It stops and asks for the SMTP URL, because the site cannot start without it. Run the printed command in your own terminal; it reads the value without showing it, so it stays out of the screen and the shell history:

   ```bash
   bash -c 'read -rsp "SMTP URL: " u && printf %s "$u" | gcloud secrets versions add skillcheck-smtp-url --project my-project --data-file=-'
   ```

   The SMTP URL is `smtps://<user>:<password>@<host>:465`, where every special character in the user and the password is percent-encoded (an `@` becomes `%40`). For a Gmail test: `smtps://you%40gmail.com:<16-letter app password without spaces>@smtp.gmail.com:465`. For Brevo or another provider, use the SMTP host, login and key from its dashboard.
3. Run `scripts/deploy.sh` again. It creates the database (about 10 minutes the first time), the server and the migration job, builds and pushes the image, runs the migrations, rolls out the server and checks `/api/health`. It prints the site URL.

After a deploy, `terraform plan` (run in `infra/` with the same variables) should show no changes. If `gcloud` has changed a field that Terraform tracks, it will show up there; please report that as a known issue.

If `terraform init` on macOS complains about the lock file, run `terraform providers lock -platform=darwin_arm64 -platform=linux_amd64` in `infra/`.

### 4. Check it works

Open `<url>/signup`, sign up, and wait for the verification email.

### 5. Custom domains (optional)

**The app.** The domain first needs its ownership verified in Google Search Console for the Google account you deploy with (verifying `example.com` covers `app.example.com`). Then set `SKILLCHECK_DOMAIN=app.example.com`, run `scripts/deploy.sh`, and add the DNS records it prints at your registrar (`terraform output dns_records` in `infra/` shows them again). The certificate follows within about an hour. Sign-up, verification and invitation emails link to this address.

**The landing page.** Set `SKILLCHECK_SITE_DOMAIN=example.com` as well and run `scripts/deploy.sh`. Terraform adds Firebase to the project, creates a Hosting site named `skillcheck-<project number>` (Hosting site names are global, and the project ID is kept for Firebase's default site) and adds the domain to it. The script then builds the landing page with its buttons pointing to the app's address, uploads it with the Firebase Hosting API and prints:

- the DNS records for the domain: add the ones marked `ADD`, delete the ones marked `REMOVE`. Firebase works them out a few minutes after the domain is added, so the list can be empty on the first deploy. To see them later without a full deploy, refresh Terraform's view of them and print them, from the repository root with the deploy variables exported:

  ```bash
  terraform -chdir=infra apply -refresh-only \
    -var "project_id=$SKILLCHECK_PROJECT" -var "billing_account=$SKILLCHECK_BILLING_ACCOUNT" \
    -var "mail_from=$SKILLCHECK_MAIL_FROM" -var "region=${SKILLCHECK_REGION:-europe-west1}" \
    -var "domain=${SKILLCHECK_DOMAIN:-}" -var "site_domain=$SKILLCHECK_SITE_DOMAIN" \
    -var "platform_admin_emails=${SKILLCHECK_PLATFORM_ADMINS:-}" \
    -var "ms_tenant_id=${SKILLCHECK_MS_TENANT_ID:-}" -var "ms_client_id=${SKILLCHECK_MS_CLIENT_ID:-}"
  terraform -chdir=infra output site_dns_records
  ```

  A refresh-only apply changes nothing in Google Cloud; it only updates the state.
- the site's own `https://skillcheck-<project number>.web.app` address, which works straight away.

Firebase checks the records by itself and issues the certificate once they are in place, usually within an hour, sometimes up to a day.

If the landing page fails to build or upload, the deploy still prints the DNS records and runs the app's health check, then ends with an error naming the landing page; the app is already deployed by then. Fix the cause and run `scripts/deploy.sh` again.

At a registrar that allows only A records at the bare domain (no CNAME or ALIAS there, as at GoDaddy):

1. In the domain's DNS settings, add the TXT and A records the deploy printed for the bare domain (host `@`), and delete the registrar's own A record for `@` (often a "Parked" record) if the deploy marks it `REMOVE`.
2. Add the app's record for the `app` host as printed under the app's DNS records.
3. `www.<site domain>` is added to Firebase Hosting as a permanent redirect to the bare domain (Terraform variable `site_www_redirect`, on by default), with its own certificate. Point `www` at Firebase as the deploy prints under the site's DNS records (a CNAME from `www` to the bare domain also works, since the bare domain's A record is Firebase's); no registrar forwarding is needed.

**A domain mapping created in the console.** If the app's domain was first mapped to Cloud Run in the Google Cloud console, Terraform does not know about it and the deploy fails because the mapping already exists. Import it once, from the repository root, with the deploy variables exported; replace `<region>`, `<project>` and `<domain>` (the value of `SKILLCHECK_DOMAIN`):

```bash
terraform -chdir=infra init -backend-config="bucket=$SKILLCHECK_STATE_BUCKET"
terraform -chdir=infra import \
  -var "project_id=$SKILLCHECK_PROJECT" -var "billing_account=$SKILLCHECK_BILLING_ACCOUNT" \
  -var "mail_from=$SKILLCHECK_MAIL_FROM" -var "region=${SKILLCHECK_REGION:-europe-west1}" \
  -var "domain=$SKILLCHECK_DOMAIN" -var "site_domain=${SKILLCHECK_SITE_DOMAIN:-}" \
  'google_cloud_run_domain_mapping.site[0]' locations/<region>/namespaces/<project>/domainmappings/<domain>
```

Then run `scripts/deploy.sh` as usual.

### Background jobs and alerts

Besides the server, the deploy creates a **sweep** job (Cloud Run job `skillcheck-sweep`) that Cloud Scheduler starts every hour. It closes attempts whose time ran out, emails the members about submissions nobody was told of yet, and deletes candidate data past each workspace's retention. Running it more often is harmless. Its logs:

```bash
gcloud logging read 'resource.type=cloud_run_job AND resource.labels.job_name=skillcheck-sweep' --project "$SKILLCHECK_PROJECT" --limit 50
```

Set `SKILLCHECK_ALERT_EMAIL` (for example `alerts@example.test`) to get an email from Cloud Monitoring when the app's health check fails, when the server logs an error (Google Cloud Error Reporting reads the server's own logs; there is no SDK and no extra service) or when a job fails. Without it the checks still run but nobody is told.

The legal pages name the region where the data is stored, from `SKILLCHECK_REGION` (default `europe-west1`, Belgium). The deploy passes it to both the app and the landing page, so redeploy both after changing the region.

**Before you invite companies:** the legal texts (privacy policy, terms, data-processing agreement, sub-processors) are placeholders. Have a lawyer review them, fill in the legal entity, country and contact address, and remove the placeholder warning (`apps/web/src/legal/`).

**Restoring the database:** the runbook [`docs/operations/restore.md`](docs/operations/restore.md) restores a backup into a new Cloud SQL instance, runs the sweep against it so data deleted since the backup is deleted again, checks it, and only then switches the app over. Rehearse it once after the first deploy.

### 6. Every later deploy

Commit, then run `scripts/deploy.sh`. Migrations must stay compatible with the running version: the old version keeps serving while the new one is prepared, and if a migration fails the server is left unchanged.

Changing `SESSION_SECRET` signs everyone out. Changing `KEY_SECRET` breaks every open candidate and invitation link and the platform admin's authenticator (enrol it again). Links mailed before `KEY_SECRET` existed were signed with `SESSION_SECRET` and still work while it is unchanged.

The migrations run as Cloud SQL's `postgres` user, which is not a superuser and does not bypass row-level security. The `workspaces` and `memberships` tables force row-level security, so a migration that changes *data* in them must first set the row-level security context (`app.workspace_id` / `app.user_id`, see `apps/api/src/db/rls.sql`); otherwise it silently changes no rows.

### 7. Logs

The commands below use the deploy variables; set `SKILLCHECK_REGION=europe-west1` too if you left it at the default.

```bash
gcloud run services logs read skillcheck --region "$SKILLCHECK_REGION" --project "$SKILLCHECK_PROJECT"
gcloud logging read 'resource.type=cloud_run_job AND resource.labels.job_name=skillcheck-migrate' --project "$SKILLCHECK_PROJECT" --limit 50
```

### 8. Rollback

```bash
gcloud run services update-traffic skillcheck --to-revisions <earlier revision>=100 --region "$SKILLCHECK_REGION" --project "$SKILLCHECK_PROJECT"
```

List the revisions with `gcloud run revisions list --service skillcheck --region "$SKILLCHECK_REGION" --project "$SKILLCHECK_PROJECT"`. Or check out an earlier commit and run `scripts/deploy.sh`. A migration that already ran is not undone. After this release, rolling back to an earlier image makes invitation links sent by the new version unusable (they show as expired); resend them after rolling forward again.

The traffic stays pinned to that revision until you send it back to the newest one:

```bash
gcloud run services update-traffic skillcheck --to-latest --region "$SKILLCHECK_REGION" --project "$SKILLCHECK_PROJECT"
```

`scripts/deploy.sh` does this itself after each rollout.

### 9. Costs

Rough monthly estimate at low traffic and the default sizes (prices change; check the Google Cloud pricing pages):

| Part | About |
|---|---|
| Cloud SQL `db-f1-micro`, 10 GB disk, backups | $10-13 |
| Cloud Run (scales to zero) | $0, within the free allowance |
| Artifact Registry, Secret Manager, logs | $0-1 |
| Firebase Hosting (landing page) | $0, within the free allowance |
| Total | about $15 |

A budget alert is created at 30 a month in your billing account's currency (`budget_amount`). Left out on purpose, with when to add each:

- **High availability** for the database: when downtime of a few minutes during a Google maintenance window is no longer acceptable.
- **A dedicated-core database** (instead of the shared core): when the database is slow under steady use.
- **A second server instance**: not possible yet, see the limits below.
- **An always-warm instance** (`min_instances = 1`, about $5-10 more): when the pause on the first visit after a quiet period bothers real users.

### Limits

- One server instance only: the rate-limit store is in memory.
- The database is single-zone on a shared core.
- The first visit after a quiet period takes a few seconds.
- Errors in the browser are not collected; only the server's are.

### 10. Tearing down

In `infra/database.tf` set `deletion_protection = false` and `deletion_protection_enabled = false` for the database. Then, in `infra/`, with the deploy variables exported:

```bash
terraform init -backend-config="bucket=$SKILLCHECK_STATE_BUCKET"
terraform apply \
  -var "project_id=$SKILLCHECK_PROJECT" -var "billing_account=$SKILLCHECK_BILLING_ACCOUNT" \
  -var "mail_from=$SKILLCHECK_MAIL_FROM" -var "region=${SKILLCHECK_REGION:-europe-west1}" \
  -var "domain=${SKILLCHECK_DOMAIN:-}" -var "site_domain=${SKILLCHECK_SITE_DOMAIN:-}" \
  -var "platform_admin_emails=${SKILLCHECK_PLATFORM_ADMINS:-}"
terraform destroy   # the same -var options as above
```

Then delete the state bucket (`gcloud storage rm -r gs://$SKILLCHECK_STATE_BUCKET`). Backups go with the instance. Undo the edit in `infra/database.tf` afterwards.

## Tests

`pnpm typecheck` checks the types and `pnpm test` runs the tests of all packages and of the landing page uploader (`scripts/deploy-site.test.mjs`). `scripts/test-deploy.sh` checks the deploy script with fake `gcloud`, `terraform`, `docker`, `pnpm` and `node` commands; `terraform test` in `infra/` checks the infrastructure without touching Google Cloud. The API tests start PostgreSQL in Docker, so Docker must be running. Docker Desktop users may need to point to its socket first, for example `export DOCKER_HOST=unix://$HOME/.docker/desktop/docker.sock`. The engine tests also compare the engine with the Python checker in `assessment-generator-prompt.md`, which needs `python3`.

`pnpm e2e` runs the end-to-end test (see [Run the end-to-end test](#run-the-end-to-end-test)).

The same checks, the end-to-end test included, run on GitHub for every push.

## Plans

- [Release 1, plan 1: foundation](docs/superpowers/plans/2026-12-09-skillcheck-r1-p1-foundation.md): done (accounts, teams, engine). Open items from its reviews are in [the follow-ups](docs/superpowers/plans/2026-12-09-skillcheck-r1-p1-followups.md).
- [Release 1, plan 2: projects and question files](docs/superpowers/plans/2026-12-09-skillcheck-r1-p2-projects.md): built. Projects, uploading and checking question files, editing a question, downloading, and two template question sets. Open items from its reviews are in [the follow-ups](docs/superpowers/plans/2026-12-09-skillcheck-r1-p2-followups.md).
- [Release 1, plan 3: candidates and invitations](docs/superpowers/plans/2026-12-09-skillcheck-r1-p3-candidates.md): built. Candidates with extra time, CSV import, email invitations with personal links, the monthly free cap, the candidate link page and the platform admin dashboard. Open items from its reviews are in [the follow-ups](docs/superpowers/plans/2026-12-09-skillcheck-r1-p3-followups.md).
- [Release 1, plan 4: taking an assessment](docs/superpowers/plans/2026-12-09-skillcheck-r1-p4-taking.md): built. The server-owned test flow with autosave, offline handling and time-outs, preview as candidate, progress and scores for admins, and retakes. Open items from its reviews are in [the follow-ups](docs/superpowers/plans/2026-12-09-skillcheck-r1-p4-followups.md).
- [Deploy to Google Cloud](docs/superpowers/plans/2026-12-09-skillcheck-gcp-deploy.md): built (see [Deploy to Google Cloud](#deploy-to-google-cloud)). One Docker image on Cloud Run, PostgreSQL on Cloud SQL and email through any SMTP provider, in one EU region for about $15 a month at low traffic.
- [Deploy to AWS](docs/superpowers/plans/2026-12-09-skillcheck-aws-deploy.md): planned, not built yet. The same app on ECS Fargate behind an HTTPS load balancer, PostgreSQL on RDS and email through Amazon SES, in one EU region for about $45-60 a month. Google Cloud is the cheaper start; the two plans share their first tasks.
- [Release 1, plan 5: reviewing, branding, data protection and launch](docs/superpowers/plans/2026-12-10-skillcheck-r1-p5-review.md): built. Evaluations and decisions, the Candidates status, CSV and PDF reports, workspace branding and settings, the submission email, the hourly sweep, retention and erasure, the data-processing agreement, the placeholder legal pages, the owner's funnel numbers, error alerts, the restore runbook and the end-to-end test. This finishes Release 1.

---

# About the repository

## Project layout

| Path | What it is |
|---|---|
| `index.html` | The prototype: HTML, CSS and JavaScript in one file |
| `fonts/` | Noto Sans subsets used for PDF reports, with their license (`OFL.txt`) |
| `assessment-generator-prompt.md` | LLM prompt and checker for creating question files |
| `examples/` | A valid sample question file |
| `packages/engine/` | Hosted version: question-file checks, draws, timer and scoring; runs on the server and in the browser |
| `apps/api/` | Hosted version: the server (Fastify, PostgreSQL with Drizzle) |
| `apps/e2e/` | Hosted version: the end-to-end test (Playwright) |
| `apps/web/` | Hosted version: the web app (React), and the landing page built from it as a static site (`site.html`, `vite.site.config.ts`) |
| `docker-compose.yml`, `.env.example` | Local PostgreSQL and Mailpit, and the settings template |
| `.github/workflows/` | Checks that run on GitHub |
| `docs/superpowers/` | The design and the build plans |
| `LICENSE` | MIT license for the code and documents |

## Third-party components

- [Noto Sans and Noto Sans Mono](https://fonts.google.com/noto) by Google, SIL Open Font License 1.1 (`fonts/OFL.txt`). Included as subsets.
- [jsPDF](https://github.com/parallax/jsPDF) 2.5.1 (MIT), loaded from cdnjs when a PDF is first created.
- [Roboto, Roboto Mono and Material Symbols](https://fonts.google.com) from Google Fonts (SIL OFL 1.1 and Apache 2.0), loaded from Google's CDN.
- [Lucide](https://lucide.dev) icons (`lucide-react`, ISC), bundled with the hosted web app.

## License

Vettora is released under the [MIT License](LICENSE). The fonts in `fonts/` keep their own license, the SIL Open Font License 1.1 (`fonts/OFL.txt`).
