# Vettora Release 1 · Plan 3: Candidates and invitations — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins add candidates one by one or by CSV import, give extra time, invite them to projects by email with a personal link (resend, copy or cancel it), and see this month's usage against the free cap; a candidate opening the link sees a landing page that says whether the assessment is available.

**Architecture:** Three new workspace-scoped tables with forced row-level security: `candidates`, `invitations` (one per candidate and project) and `usage` (one row per workspace and month). A `candidates` module in `apps/api` holds candidates, invitations, links and the CSV import; a `usage` module holds the monthly counter and the cap. Candidate links carry the workspace id, the invitation id and an HMAC, so the database stores no link secret and the public link page can set the row-level security context before it reads anything. The web app gets a Candidates page, a candidate dialog, a CSV import dialog and the public link page `/a/:token`.

**Tech Stack:** As Plans 1–2: Node 22, TypeScript strict ESM, pnpm 9, Fastify 5 + zod 4, Drizzle + PostgreSQL 16 (Testcontainers in tests), React 18 + Vite + React Router 6 + TanStack Query, Vitest + Testing Library, nodemailer.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md` (sections 5.2 and 5.4; data model in section 7). The product is now called **Vettora** in everything users see; code names (`@skillcheck/*`, tables, `SKILLCHECK_*`) stay.

## Where this plan sits

Release 1 is built in five plans. Plans 1–2 and the Google Cloud deploy are live. This is Plan 3; Plan 4 builds taking an assessment (attempts, the Begin button, preview), Plan 5 the launch items. The branch starts from `rename-vettora` (not yet merged into `main`).

Decisions in this plan (each one a ruling the reviewer may challenge):
- **Links are signed, not stored.** A link token is base64url of `workspaceId (16 bytes) ‖ invitationId (16 bytes) ‖ HMAC-SHA256(key, those 32 bytes)` (86 characters). The key is `HMAC-SHA256(SESSION_SECRET, "candidate-link-v1")`. The spec's outline says "link token (stored hashed)"; storing nothing is stronger against a database leak, and it lets admins copy the same link again (a hashed token could only be replaced). Cost if wrong: changing `SESSION_SECRET` breaks every open link; the README says so.
- **One link per invitation.** Resend emails the same link and restarts its expiry; Copy link returns it without an email. Cancelling an invitation deletes it, so its link stops working; inviting again makes a new link.
- **Who can be invited where.** An archived project, or one without a question file, takes no new invitations (409). Deleting a project or a candidate deletes its invitations (no attempts exist yet; Plan 4 revisits this).
- **The usage counter is built here, called in Plan 4.** `countStart` (one count per started assessment, refused at the cap, reset each calendar month in UTC) and the cap-reached email are built and tested in this plan; Plan 4 calls them when a candidate presses Begin. The link page already shows the "not available right now" message when the cap is reached.
- **Invitation emails are limited** to 10 × the monthly cap per workspace and month (250 by default), counted in `usage.invites_sent`, to protect the sending reputation. Copy link is not limited.
- **Left for Plan 4:** retakes (they are attempts), resuming a started assessment with the same link, and the Begin button.
- **Link page in this plan.** `/a/:token` shows the company, the assessment and the candidate's name, and one of: available ("You'll be able to start it from this page soon." until Plan 4 adds Begin), expired, closed, not available right now (cap), or invalid link.

## Global Constraints

- Node 22 LTS, TypeScript `strict: true`, ES modules, pnpm 9 workspaces. No JavaScript files in `apps/` or `packages/` except generated output.
- **The repo is public.** No secrets, project IDs, emails or personal data in it. Test data uses `example.test` addresses.
- Commits: Conventional Commits (`feat(api): …`), author `sciobanu <5318270+sciobanu@users.noreply.github.com>`, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Every table holding company data has a `workspace_id` column protected by row-level security, **forced** (spec section 6).
- All times in API responses are epoch milliseconds from the server clock (`app.now()`); months are calendar months in UTC, written `YYYY-MM`.
- User-facing name: **Vettora**. Interface language English; copy as quoted in this plan.
- Candidate fields, trimmed: name 1–80 characters; email a valid address up to 254 characters, unique per workspace ignoring case; extra time one of `0`, `25`, `50`, `100` (percent).
- Link expiry: `projects.link_days`, default **14**, allowed 1–90; an invitation expires `link_days` days after its last email or creation.
- Free cap: `workspaces.monthly_cap` (default 25, already in the schema). A start is counted only while `started < monthly_cap`.
- CSV import: at most **500** rows per file; columns as in the prototype with email instead of username: `name`, `email`, `projects` (names separated by `|` or `;`), `extra time` (25, 50 or 100).

## Review Focus

1. **A candidate or invitation id from another workspace** in any candidate or invitation URL should answer 404 ("Candidate not found." / "Invitation not found.") and change nothing. *Test: Task 3 `another workspace's candidate is invisible and untouchable`, Task 4 `another workspace's invitation is invisible and untouchable`.*
2. **The same email in another case** (`Ana@Example.test` after `ana@example.test`) should be refused with 409 "A candidate with this email already exists.", and in a CSV a repeated email is an error on the later row. *Tests: Task 3 `email is unique per workspace ignoring case`, Task 5 `a repeated email in the file is an error on the later row`.*
3. **An email that fails to send** (SMTP down) should keep the invitation, mark it "not sent" and answer normally, never 500; Resend then works. *Test: Task 4 `a failed email keeps the invitation as not sent`.*
4. **A CSV exported by Excel** (BOM, semicolons, quoted fields with commas, CRLF line endings) should import like a plain one. *Test: Task 7 `parses Excel-style CSV`.*
5. **Two candidates starting at once when one place is left** should count exactly one; the other is refused. *Test: Task 2 `parallel starts at the cap count once`.*

---

### Task 1: Candidates, invitations and usage tables

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/db/rls.sql`
- Create: `apps/api/drizzle/0003_candidates.sql` (+ snapshot and journal, generated)
- Test: `apps/api/test/isolation.test.ts`

**Interfaces:**
- Produces (Drizzle):
  - `projects.linkDays` (`link_days`, integer, not null, default 14).
  - `candidates`: `id` uuid default `gen_random_uuid()`, `workspaceId` (FK workspaces, not null), `name` text not null, `email` citext not null, `extraTime` (`extra_time`, integer, not null, default 0), `createdAt`. Unique index `candidates_workspace_email` on (`workspace_id`, `email`); check constraint `extra_time IN (0, 25, 50, 100)`.
  - `invitations`: `id` uuid default `gen_random_uuid()`, `workspaceId` (FK, not null), `projectId` (FK projects, `onDelete: "cascade"`), `candidateId` (FK candidates, `onDelete: "cascade"`), `sentAt` (`sent_at`, timestamptz, nullable), `expiresAt` (`expires_at`, timestamptz, not null), `createdAt`. Unique index `invitations_project_candidate` on (`project_id`, `candidate_id`); index on `workspace_id`.
  - `usage`: `workspaceId` (FK, not null), `month` text not null, `started` integer not null default 0, `invitesSent` (`invites_sent`) integer not null default 0, `capNotifiedAt` (`cap_notified_at`, timestamptz, nullable). Primary key (`workspace_id`, `month`).

- [ ] **Step 1: Write the failing tests** in `isolation.test.ts`, in the style of the existing `projects:` tests, for each of `candidates`, `invitations` and `usage`:
  - `<table>: a workspace context sees and writes only its own rows` (UPDATE and DELETE aimed at the other workspace's row affect 0 rows);
  - `<table>: inserting a row for another workspace is refused` (expect `row-level security`);
  - `<table>: a user-only context sees no rows`.
  Plus `candidates: the same email in another case is refused in one workspace and allowed in another`, and `invitations: deleting a project deletes its invitations`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- isolation`. Expected: FAIL (tables not defined).
- [ ] **Step 3:** Add the column and tables, generate with `pnpm --filter @skillcheck/api drizzle-kit generate --name candidates`, and add to `rls.sql` in the existing style: `ENABLE` + `FORCE ROW LEVEL SECURITY` and one `FOR ALL` policy each (`ca_all`, `in_all`, `us_all`), `USING` and `WITH CHECK` both `workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid`.
- [ ] **Step 4:** Run the isolation tests, then `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): candidates, invitations and usage tables with row-level security`.

### Task 2: Usage counter and the free cap

**Files:**
- Create: `apps/api/src/usage/service.ts`, `apps/api/src/usage/routes.ts`
- Modify: `apps/api/src/app.ts` (register routes), `apps/api/src/email/templates.ts`
- Test: `apps/api/test/usage.test.ts`

**Interfaces:**
- Produces:
  - `monthOf(now: number): string` → UTC `YYYY-MM`.
  - `type Usage = { month: string; started: number; cap: number; reached: boolean; invitesSent: number; inviteLimit: number }`; `getUsage(tx: Tx, workspaceId: string, now: number): Promise<Usage>` (no row yet → zeros). `inviteLimit = cap * 10`.
  - `countStart(tx: Tx, workspaceId: string, now: number): Promise<{ counted: boolean; justReached: boolean }>`: upserts the month row, then one `UPDATE … SET started = started + 1 WHERE … AND started < (SELECT monthly_cap FROM workspaces WHERE id = …) RETURNING started`; `justReached` is true when the new value equals the cap.
  - `countInviteEmail(tx: Tx, workspaceId: string, now: number): Promise<void>`: same pattern on `invites_sent` against `cap * 10`; at the limit throws `HttpError(429, "This workspace has sent this month's maximum of {limit} invitation emails. Copy the link instead, or try again next month.")`.
  - `notifyCapReached(app: FastifyInstance, workspaceId: string, now: number): Promise<void>`: sets `cap_notified_at` only where it is null (so it runs once a month), and if it did, emails every member with `capReached`.
  - Template `capReached(workspaceName: string, cap: number, month: string, nextMonthName: string, link: string): EmailContent`, subject `"{workspaceName} reached this month's limit of {cap} candidates"`, intro `"{workspaceName} has reached its free limit of {cap} candidates for {Month YYYY}. Invited candidates who haven't started yet see that the assessment isn't available right now; anyone who already started can finish."`, action `"Open Vettora"` → `{appUrl}/app/candidates`, outro `"The count starts again on 1 {nextMonthName}."`
  - Route `GET /api/usage` (member) → `Usage`.

- [ ] **Step 1: Write the failing tests** in `usage.test.ts` (Testcontainers app as in `projects.test.ts`; set the workspace's `monthly_cap` directly as admin where a small cap helps):
  - `counts starts until the cap, then refuses`: cap 2 → `counted` true, true (second `justReached` true), then false; `getUsage` shows `started: 2, reached: true`.
  - `the count starts again in the next month`: at cap in 2026-12, a start at `Date.UTC(2027, 0, 1)` counts and `getUsage` for January shows 1.
  - `parallel starts at the cap count once`: cap 3 with 2 used, five parallel `countStart` calls in separate transactions → exactly one `counted`.
  - `each workspace has its own count`.
  - `the cap email goes to every member once a month`: two members; `notifyCapReached` twice → `MemoryMailer.sent` has 2 mails (one each) with the subject above.
  - `invitation emails are limited to ten times the cap`: cap 1 → 10 calls succeed, the 11th rejects with 429 and the message above.
  - `GET /api/usage returns this month's usage` (and 401 when signed out).
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- usage`. Expected: FAIL.
- [ ] **Step 3:** Implement the service, template and route as in Interfaces.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): monthly usage counter and the free cap`.

### Task 3: Candidates API

**Files:**
- Create: `apps/api/src/candidates/service.ts`, `apps/api/src/candidates/routes.ts`
- Modify: `apps/api/src/app.ts`, `apps/api/src/projects/service.ts` + `routes.ts` (`linkDays`)
- Test: `apps/api/test/candidates.test.ts`, `apps/api/test/projects.test.ts`

**Interfaces:**
- Produces (types exported from `candidates/service.ts`, mirrored in `apps/web/src/api.ts` by Task 6):
  - `InvitationView = { id: string; projectId: string; projectName: string; state: "invited" | "not_sent" | "expired"; sentAt: number | null; expiresAt: number }` (`expired` when `expiresAt <= now`, else `not_sent` when `sentAt` is null, else `invited`).
  - `CandidateView = { id: string; name: string; email: string; extraTime: 0 | 25 | 50 | 100; createdAt: number; invitations: InvitationView[] }`, invitations ordered by project name.
  - `listCandidates(tx, now): Promise<CandidateView[]>` ordered by name; `createCandidate(tx, workspaceId, now, input: { name; email; extraTime }): Promise<CandidateView>`; `updateCandidate(tx, id, now, patch)`; `deleteCandidate(tx, id)`.
  - Routes (member): `GET /api/candidates`, `POST /api/candidates` (201), `PATCH /api/candidates/:candidateId`, `DELETE /api/candidates/:candidateId` (204). Errors: 404 "Candidate not found." (malformed ids too, as projects do), 409 "A candidate with this email already exists." (catch the unique violation, code `23505`).
  - Projects: `ProjectDetail` gains `linkDays: number`; `PATCH /api/projects/:projectId` accepts `linkDays` (integer 1–90). Duplicate copies it.

- [ ] **Step 1: Write the failing tests** in `candidates.test.ts`:
  - `creates, lists, edits and deletes a candidate` (trimmed name, email kept as typed, extraTime 25, `invitations: []`).
  - `email is unique per workspace ignoring case` (409 with the message above, also on PATCH).
  - `rejects bad fields` (empty name, 81 characters, invalid email, extraTime 30 → 400).
  - `another workspace's candidate is invisible and untouchable` (GET list excludes it; PATCH/DELETE → 404; row unchanged).
  - `signed-out requests get 401`.
  In `projects.test.ts`: `link days default to 14, can be set from 1 to 90 and are copied by duplicate` (0 and 91 → 400).
- [ ] **Step 2:** Run the two test files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): candidates with extra time`.

### Task 4: Invitations, links and the link page API

**Files:**
- Create: `apps/api/src/candidates/links.ts`, `apps/api/src/candidates/invitations.ts`
- Modify: `apps/api/src/candidates/routes.ts`, `apps/api/src/email/templates.ts`, `README.md` (one sentence under the deploy section: changing `SESSION_SECRET` signs everyone out and breaks every open candidate link)
- Test: `apps/api/test/links.test.ts`, `apps/api/test/invitations.test.ts`

**Interfaces:**
- Consumes: `countInviteEmail`, `getUsage` (Task 2); `CandidateView`, `InvitationView` (Task 3).
- Produces:
  - `links.ts`: `signLink(secret: string, workspaceId: string, invitationId: string): string` and `readLink(secret: string, token: string): { workspaceId: string; invitationId: string } | null` (wrong length, bad base64url or bad MAC → null; compare with `timingSafeEqual`). `linkUrl(appUrl, token) = {appUrl}/a/{token}`.
  - Template `candidateInvite(workspaceName, candidateName, projectName, link, expiresAt: number): EmailContent`, subject `"{workspaceName} invited you to an assessment"`, intro `"Hello {candidateName}, {workspaceName} invited you to take the {projectName} assessment on Vettora."`, action `"Open the assessment"`, outro `"This link is personal, so please don't share it. It works until {D Month YYYY} (UTC)."` (format with `Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })`).
  - `invite(app, workspaceId, candidateId, projectId): Promise<InvitationView>`; `resend(app, workspaceId, invitationId)`; `copyLink(app, workspaceId, invitationId): Promise<{ url: string }>`; `cancel(app, workspaceId, invitationId)`.
  - Sending order: the database work commits first (create the invitation, or for resend restart `expiresAt = now + linkDays days`, and `countInviteEmail`), then the email is sent outside the transaction; on success `sent_at` is set to now; on failure the error is logged and the invitation stays `not_sent`.
  - Routes (member): `POST /api/candidates/:candidateId/invitations` `{ projectId }` → 201 `InvitationView`; `POST /api/invitations/:invitationId/resend` → `InvitationView`; `GET /api/invitations/:invitationId/link` → `{ url }`; `DELETE /api/invitations/:invitationId` → 204. Errors: 404 "Invitation not found." / "Candidate not found." / "Project not found."; 409 "This candidate is already invited to this project."; 409 "This project is archived. Restore it to invite candidates."; 409 "Upload the assessment first."; 403 "Confirm your email address before inviting candidates." when the signed-in user's `users.email_verified_at` is null (spec 5.1: the email must be verified before the first assessment is sent). The same check guards resend and the CSV import (Task 5); Copy link is allowed.
  - Public route (no session) `GET /api/take/:token` → `{ workspaceName: string; projectName: string; candidateName: string; state: "available" | "expired" | "closed" | "unavailable" }`, read inside `withWorkspace(readLink(...).workspaceId)`: `closed` when the project is archived or has no file, else `expired` when past `expiresAt`, else `unavailable` when this month's usage has reached the cap, else `available`. Invalid token or missing invitation → 404 "This link isn't valid. Check that you copied all of it, or ask the hiring team for a new one."

- [ ] **Step 1: Write the failing tests.** `links.test.ts`: `a signed link reads back`, `the token is 86 base64url characters`, `a changed character, a truncated token or another secret reads as null`. `invitations.test.ts`:
  - `inviting emails the candidate a working link` (MemoryMailer gets one mail to the candidate with the subject above; the link in its text opens `GET /api/take/:token` with `state: "available"` and the right names; view `state: "invited"`, `expiresAt = now + 14 days`).
  - `copy link returns the same link without an email`.
  - `resend sends the same link again and restarts the expiry` (advance the test clock 10 days first).
  - `expired links say so` (advance past 14 days → `state: "expired"`; the candidate view shows `expired`).
  - `a cancelled invitation's link stops working` (404 with the message above).
  - `archived projects and projects without a file take no invitations` (409s) and `a closed project's link says closed` (archive after inviting).
  - `the link page says unavailable when the cap is reached` (set `usage.started` to the cap as admin).
  - `inviting twice to the same project is refused` (409).
  - `an admin with an unconfirmed email can't invite` (403 with the message above; nothing created, no mail).
  - `a failed email keeps the invitation as not sent`: a mailer whose `send` rejects → 201 with `state: "not_sent"`; with a working mailer again, resend → `invited`.
  - `another workspace's invitation is invisible and untouchable` (resend/link/delete → 404), and a token signed for workspace A with B's invitation id → 404.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces. For the failed-email test, replace `send` on the `MemoryMailer` that `testApp` returns with one that rejects, then restore it.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): candidate invitations with personal links`.

### Task 5: CSV import API

**Files:**
- Create: `apps/api/src/candidates/import.ts`
- Modify: `apps/api/src/candidates/routes.ts`
- Test: `apps/api/test/import.test.ts`

**Interfaces:**
- Consumes: `createCandidate` (Task 3), `invite` (Task 4).
- Produces: `POST /api/candidates/import` with body `{ rows: { line: number; name: string; email: string; projects: string[]; extraTime: string }[] }` (1–500 rows, else 400) → `ImportResult = { rows: { line: number; status: "created" | "existing" | "error"; errors: string[]; warnings: string[]; invited: number }[] }`. Per row: missing name → error `"missing name"`; invalid email → `"invalid email"`; an email repeated earlier in the file → `"email repeated from line {n}"`; an email that already exists → status `existing` (name and extra time unchanged, warning `"already a candidate: name and extra time not changed"`); extra time empty → 0, otherwise must be `0`, `25`, `50` or `100` (warning `"extra time must be 25, 50 or 100"`, used 0); each project name is matched ignoring case: unknown → warning `"no project “{name}”"`, archived or without a file → warning `"“{name}” takes no invitations"`, already invited → warning `"already invited to “{name}”"`; every other project is invited (emails sent as in Task 4). Rows are processed in order; a row with errors creates nothing.

- [ ] **Step 1: Write the failing tests** in `import.test.ts`: `imports new candidates and invites them` (2 rows, 2 projects → 2 created, 3 invitations, 3 emails); `a repeated email in the file is an error on the later row`; `an existing candidate is reused and invited`; `bad rows are reported and skipped` (missing name, invalid email, extra time 30 with its warning); `unknown, archived and already-invited projects are warnings`; `more than 500 rows is refused`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- import`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): candidate CSV import`.

### Task 6: Candidates page

**Files:**
- Create: `apps/web/src/pages/candidates/CandidatesPage.tsx`, `CandidateDialog.tsx`, `InvitationChip.tsx`
- Modify: `apps/web/src/App.tsx` (route `candidates`), `apps/web/src/shell/AppShell.tsx` (rail item "Candidates", icon `group`, between Projects and Members), `apps/web/src/api.ts`, `apps/web/src/pages/projects/ProjectDialog.tsx` (field "Links expire after (days)", 1–90)
- Test: `apps/web/test/CandidatesPage.test.tsx`, `apps/web/test/AppShell.test.tsx`, `apps/web/test/ProjectsPage.test.tsx`

**Interfaces:**
- Consumes: the API of Tasks 2–5.
- Produces (`api.ts`): types `Usage`, `InvitationView`, `CandidateView`, `ImportResult`, `TakeView`; functions `getUsage`, `getCandidates`, `createCandidate`, `updateCandidate`, `deleteCandidate`, `inviteCandidate(candidateId, projectId)`, `resendInvitation(id)`, `getInvitationLink(id)`, `cancelInvitation(id)`, `importCandidates(rows)`, `getTake(token)`; ids through `encodeURIComponent`.

Page content:
- Header "Candidates", text "Add the people you want to assess and invite them to projects. Each invitation emails a personal link.", buttons "Import CSV" (outlined; opens Task 7's dialog, a disabled placeholder until then is fine) and "New candidate" (fab).
- Usage line: "{started} of {cap} candidates started in {Month}". When reached, an alert: "This month's free limit of {cap} candidates is reached. Invited candidates can't start until 1 {next month}; anyone who already started can finish."
- Search box (name or email). Table: Name, Email, Extra time ("+25%" or "—"), Invitations (one chip per invitation: project name plus "Not sent" or "Expired" when so), Actions (Edit, Delete with a confirm: "Delete {name}? Their invitations are cancelled and their links stop working.").
- Invitation chip menu: "Copy link" (writes to the clipboard, status "Link copied."), "Resend email" (status "Email sent to {email}."), "Cancel invitation" (confirm "Cancel {project} for {name}? The link stops working.").
- Candidate dialog (new and edit): Full name, Email, Extra time (select: None, +25 %, +50 %, +100 %; hint "An accommodation, for example for dyslexia."), "Invite to projects" checkboxes listing non-archived projects that have a file (others not listed). On save the page creates or patches the candidate, then invites newly ticked projects and cancels unticked ones; the hint under the list says "Unticking a project cancels that invitation; its link stops working."
- Empty state: "No candidates yet. Add one, or import a CSV file."

- [ ] **Step 1: Write the failing tests** in `CandidatesPage.test.tsx` (mock `fetch` as the existing page tests do): `lists candidates with their invitations and the usage line`; `shows the limit notice when the cap is reached`; `search filters by name and email`; `new candidate creates and invites the ticked projects`; `editing unticks a project and cancels that invitation`; `copy link puts the link on the clipboard`; `an API error shows in the dialog`. In `AppShell.test.tsx`: the rail has a "Candidates" link to `/app/candidates`. In `ProjectsPage.test.tsx`: the project dialog sends `linkDays`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement, reusing `ui/Dialog.tsx`, the status-line pattern of `ProjectPage.tsx` and the existing CSS tokens.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/web test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): candidates page with invitations and usage`.

### Task 7: CSV import dialog and the candidate link page

**Files:**
- Create: `apps/web/src/pages/candidates/csv.ts`, `ImportDialog.tsx`, `apps/web/src/pages/TakePage.tsx`
- Modify: `apps/web/src/App.tsx` (public route `/a/:token`), `CandidatesPage.tsx` (wire "Import CSV"), `README.md` (Candidates in the "hosted version" summary and the plans list)
- Test: `apps/web/test/csv.test.ts`, `apps/web/test/ImportDialog.test.tsx`, `apps/web/test/TakePage.test.tsx`

**Interfaces:**
- Consumes: `importCandidates`, `getTake` (Task 6).
- Produces: `parseCsv(text: string): string[][]` (the prototype's parser: strips a BOM, picks `;` when the header line has more semicolons than commas, handles quotes, doubled quotes, CRLF, drops blank rows); `csvRows(text: string): { rows: ImportRow[] } | { error: string }` mapping headers ignoring case (`name`/`full name`/`candidate`, `email`/`e-mail`, `projects`/`project`, `extra time`/`extra`/`extratime`); a file without a `name` header uses the order name, email, projects, extra time; `line` is the file line; empty file → `{ error: "The file is empty." }`; more than 500 rows → `{ error: "The file has more than 500 candidates. Split it into smaller files." }`.

Import dialog: file picker (`.csv`); after parsing, a preview table (Row, Name, Email, Projects, Extra time) and the button "Import {n} candidates"; after the server answers, the same table with a Result column (`created` / `existing` chips, errors in red, warnings in amber) and a summary "{a} created, {b} already existed, {c} skipped. {d} invitations sent." Under the picker: "A header row with name and email, and optionally projects (names separated by |) and extra time (25, 50 or 100)."

Link page `/a/:token` (no app shell, the sign-in card layout): heading `{projectName}`, line `{workspaceName}`, then by state:
- `available`: "Hello {candidateName}. Your assessment is ready, and you'll be able to start it from this page soon."
- `expired`: "This link has expired. Ask {workspaceName} for a new one."
- `closed`: "This assessment is closed."
- `unavailable`: "This assessment isn't available right now. The hiring team has been told."
- 404: the API's message.

- [ ] **Step 1: Write the failing tests.** `csv.test.ts`: `parses a plain CSV`, `parses Excel-style CSV` (BOM + `;` + quoted field with a comma + CRLF → same rows as the plain file), `maps headers in any case and order`, `uses column order when there is no header`, `reports an empty file`, `refuses more than 500 rows`. `ImportDialog.test.tsx`: `previews, imports and shows each row's result`. `TakePage.test.tsx`: one test per state and the 404 message.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm test`, `pnpm typecheck` and `pnpm build`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): CSV import and the candidate link page`.

### Task 8: Platform admin dashboard with a per-company reset

Added at the product owner's request (2026-12-09): a Vettora user with the role **platform admin** has a dashboard in the app that lists every company with this month's usage, and can reset one company's started-candidates count and invitation-email count for the current month to zero. Company admins never see it. The dashboard shows no candidate, project or answer data (spec 5.9: support staff can't see candidate answers).

Decisions:
- **Who is a platform admin:** a signed-in user whose email is listed in the server setting `PLATFORM_ADMIN_EMAILS` (comma-separated, case-insensitive) **and** is verified. The list lives in the deploy settings, never in the repo, and can't be changed from the app. Cost if wrong: adding a platform admin needs a redeploy; a database role column can come with the Release 2 internal list.
- **Database access:** a transaction-local setting `app.platform_admin = 'on'`, set only by the platform routes after the role check, opens read access to `workspaces` and `memberships` and full access to `usage`; no other table gets a platform policy.
- **Every reset is logged** on the server (`req.log.info`) with the platform admin's user id, the workspace id, the month and the counts before the reset. An audit table is Release 2.
- Two-step sign-in (Release 2) will matter for this account; until then the README tells the operator to use a strong, unique password.

**Files:**
- Create: `apps/api/src/platform/service.ts`, `apps/api/src/platform/routes.ts`, `apps/web/src/pages/platform/PlatformPage.tsx`
- Modify: `apps/api/src/config.ts` (`PLATFORM_ADMIN_EMAILS`, default empty → `platformAdminEmails: string[]`, lower-cased), `.env.example`, `apps/api/src/db/rls.sql`, `apps/api/src/http/session.ts` (`requirePlatformAdmin`), the `/api/me` handler (`platformAdmin: boolean`), `apps/api/src/app.ts`, `apps/web/src/api.ts`, `apps/web/src/App.tsx` (route `platform`), `apps/web/src/shell/AppShell.tsx` (rail item "Platform", icon `admin_panel_settings`, only when `me.platformAdmin`), `infra/variables.tf` + `infra/run.tf` (variable `platform_admin_emails`, default `""`, passed to the service as `PLATFORM_ADMIN_EMAILS`), `scripts/deploy.sh` + `scripts/test-deploy.sh` (`SKILLCHECK_PLATFORM_ADMINS` → `-var platform_admin_emails=…`), `README.md` (deploy variables and a short "Platform admin" section)
- Test: `apps/api/test/platform.test.ts`, `apps/api/test/config.test.ts`, `apps/web/test/PlatformPage.test.tsx`, `apps/web/test/AppShell.test.tsx`, `scripts/test-deploy.sh`

**Interfaces:**
- RLS (`rls.sql`, idempotent style): `pa_ws_read ON workspaces FOR SELECT USING (current_setting('app.platform_admin', true) = 'on')`, `pa_ms_read ON memberships FOR SELECT USING (same)`, `pa_us_all ON usage FOR ALL USING (same) WITH CHECK (same)`.
- `withPlatform<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T>` in `db/client.ts`: a transaction that sets `app.platform_admin` to `on` (transaction-local).
- `requirePlatformAdmin(req)`: 401 when signed out; 403 "Not allowed." unless the user's email is in the list and `users.email_verified_at` is set.
- `type PlatformCompany = { id: string; name: string; ownerEmail: string | null; createdAt: number; month: string; started: number; cap: number; invitesSent: number; inviteLimit: number }`.
- `listCompanies(tx, now): Promise<PlatformCompany[]>` ordered by name; `resetUsage(tx, workspaceId, now): Promise<PlatformCompany>` sets `started = 0`, `invites_sent = 0`, `cap_notified_at = NULL` for the current month (no row → nothing to change); unknown or malformed id → 404 "Company not found."
- Routes: `GET /api/platform/companies` → `PlatformCompany[]`; `POST /api/platform/companies/:workspaceId/reset` → `PlatformCompany`. `GET /api/me` adds `platformAdmin: boolean`.
- Web page "Platform": heading "Platform", text "Every company on Vettora and its usage this month.", search by company name or owner email, table (Company, Owner, Created, Candidates "{started} / {cap}", Emails "{invitesSent} / {inviteLimit}", action "Reset"). Reset asks: "Reset {name}'s counts for {Month YYYY}? Candidates started and invitation emails go back to 0." then status "{name}'s counts were reset."

- [ ] **Step 1: Write the failing tests.** `platform.test.ts`: `lists every company with this month's usage` (two workspaces, one with a usage row); `reset zeroes one company's counts for the current month only` (other company and last month untouched, `cap_notified_at` cleared, a start can be counted again); `non platform admins get 403` (a normal admin, and a listed email that is not verified); `signed-out requests get 401`; `unknown company gives 404`; `the platform setting does not open candidates, invitations or projects` (inside `withPlatform`, selects from those tables return 0 rows when rows exist); `/api/me says platformAdmin only for listed, verified users`. `config.test.ts`: `PLATFORM_ADMIN_EMAILS` is split, trimmed and lower-cased; missing → `[]`. Web: `PlatformPage.test.tsx` (`lists companies`, `search filters`, `reset asks, calls the API and shows the status`); `AppShell.test.tsx` (`the Platform link shows only for platform admins`). `test-deploy.sh`: the variable reaches terraform.
- [ ] **Step 2:** Run the API, web and deploy-script tests. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; `terraform fmt` and `terraform validate` in `infra/`.
- [ ] **Step 4:** Run `pnpm test`, `pnpm typecheck`, `pnpm build`, `bash scripts/test-deploy.sh` and the existing infra tests. Expected: all pass.
- [ ] **Step 5: Commit** `feat: platform admin dashboard with a per-company usage reset`.
