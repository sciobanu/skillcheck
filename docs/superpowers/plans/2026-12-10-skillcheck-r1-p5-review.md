# Vettora Release 1 · Plan 5: Reviewing, branding, data protection and launch — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins review submitted assessments (list, detail, decisions with notes, CSV, in-browser PDF) and see each candidate's status at a glance; each workspace has its own name, logo, colour, privacy notice and retention; candidate data is deleted on time or on request; the owner of Vettora sees the funnel and is alerted when the service fails; the public site has the legal placeholders; one end-to-end test covers the whole journey.

**Architecture:** A `reviews` table (forced row-level security) holds one decision per attempt. Evaluation views are built on the server from the stored attempts (catching up the clock first, as the candidates list does) and graded with the engine; search, filters, sorting, CSV and PDF run in the browser. Branding lives on the `workspaces` row (`brand_color`, `logo` as a small base64 image served from a public, content-addressed URL). Everything that must happen without a request (time-outs nobody looked at, submission emails for them, retention deletion) runs in one idempotent **sweep**, a Cloud Run job started hourly by Cloud Scheduler. The funnel reads milestone timestamps on `workspaces` and a per-day activity table, both open to the platform admin; no candidate table gets a platform policy. Errors go to Cloud Logging in the Error Reporting format, with link tokens and request bodies never logged.

**Tech Stack:** As Plans 1–4: Node 22, TypeScript strict ESM, pnpm 9, Fastify 5 + zod 4, Drizzle + PostgreSQL 16 (Testcontainers), React 18 + Vite + React Router 6 + TanStack Query, Vitest + Testing Library; `packages/engine`. New: `jspdf` (lazy-loaded in the browser), `@playwright/test` (new package `apps/e2e`), Terraform `google_cloud_scheduler_job`, `google_monitoring_*`.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md` (sections 5.6–5.10, 5.11, 7 Review, 8 end-to-end tests). Follow-ups this plan closes: `2026-12-09-skillcheck-r1-p4-followups.md` ("For Plan 5", "Found in the browser run-through", and the clean-ups in code this plan touches).

## Where this plan sits

Release 1 is built in five plans; Plans 1–4 are live. This plan branches from `r1-p4-taking` (branch `r1-p5-review`) and finishes Release 1. Tasks 1–3 (reviewing and the Candidates status) can ship on their own before the rest.

Out of scope here because spec 5.11 puts them in Release 2: two-step sign-in, the server-side PDF, the audit log, the candidate JSON export, more templates. Already built: the internal list of workspaces (the Platform page, Plan 3/4) and company blocking. Not ported from the prototype (spec 3 non-goals): blind review, candidate comparison, question statistics, "Copy summary".

## Decisions (each one a ruling the owner may challenge)

- **One decision per attempt.** `reviews` has the attempt id as its primary key: saving again overwrites decision, note, who and when; "Clear decision" deletes the row. No history (the audit log is Release 2). A retake's new attempt starts undecided.
- **Evaluations live per project** (a tab on the project page, as in the prototype); one row per invitation; the row shows the newest attempt's status and the latest *submitted* attempt's score and decision (spec 5.4). The detail page is `/app/evaluations/:attemptId` and lists the other attempts as "Previous attempts".
- **Candidates page status** (owner's request): per invitation `in_progress` → In progress; `submitted` → the decision (Advanced / On hold / Rejected) or To review with the score; `expired` → Expired; `invited` and `not_sent` → Invited (the tooltip says "email not sent" for `not_sent`); no invitations → Not invited (cancelling deletes the invitation, so "all cancelled" is "none"). The candidate shows the most urgent: In progress > To review > Expired > Invited > Advanced > On hold > Rejected > Not invited.
- **Settings:** every member can open Settings and switch their own submission emails; only the owner changes the workspace name, colour, logo, privacy notice, retention, accepts the DPA or deletes the workspace.
- **Logo:** PNG, JPEG or WebP only (no SVG: it can carry script and jsPDF can't draw it), at most **200 KB**, checked by its first bytes on the server; stored in `workspaces.logo` as `{ type, data (base64), width, height, hash }`; served at `/api/logos/:workspaceId/:hash` with a one-year immutable cache, so emails can show it (mail clients block data URLs).
- **The submission email is in Release 1** (the caller asked for it, although spec 5.11 lists it for Release 2). Sent at once after a candidate presses Submit; for time-outs and failed sends, by the next hourly sweep. Only attempts submitted in the last 24 hours are mailed, so the first sweep after deploy doesn't mail old results. Each member can switch it off for themselves (`memberships.notify_submissions`, default on).
- **The sweep is a Cloud Run job, not an endpoint.** Cloud Scheduler calls the Cloud Run Jobs API hourly with its own service account (`run.invoker` on that job only). No public route, no token check in the app, same image and database user (`skillcheck_app`, so RLS still applies) as the server. Hourly rather than daily so time-outs get their email within the hour; retention deletion is idempotent, so running it 24 times a day is harmless.
- **Retention rule:** a candidate (with all invitations, attempts and decisions) is deleted when nothing about them happened for the workspace's `retention_months` (default 6, options 1–24): the latest of the candidate's creation, any invitation's creation or sending, and any submission is older than that many calendar months, and no attempt is in progress. This also clears candidates who were invited but never started.
- **"Delete everything about this email address"** deletes the workspace's candidate with that email (case-insensitive), which cascades to everything else; the answer is the same whether or not one existed. Candidate data exists nowhere else (logs carry no addresses).
- **Data-processing agreement:** accepted with a required checkbox at sign-up (`workspaces.dpa_accepted_at`, `dpa_version`). Existing workspaces: the owner sees a banner with "Accept the agreement" until they do; nothing is blocked (Vettora has a handful of early users, and blocking invitations would break running hiring).
- **Deleting a workspace** (spec 5.1, needed for the funnel's "workspace deleted"): owner only, confirmed by typing the name; deletes candidates, projects and memberships at once, clears logo and notice, keeps the row as `status = 'deleted'` with `deleted_at` for the funnel.
- **Funnel:** weekly cohorts by sign-up week (Monday, UTC). "Active in week N" = a member used the app on any day from day 7(N−1) to day 7N after sign-up (recorded once per workspace per day). Cohorts too young for week 4 or 8 show "—", not 0. Milestones are backfilled for existing workspaces in the migration; activity starts with this release.
- **Error monitoring is Google Cloud Error Reporting** fed by the server's own logs: no new sub-processor, no SDK, no secret. Logs use `severity` and the Error Reporting format; URLs have link tokens replaced by `:token`; request bodies are never logged. Alerts (errors, job failures, uptime) go by email to `alert_email` through Cloud Monitoring. Browser errors are not collected in Release 1.
- **Restore:** a runbook with exact commands restores into a *new* instance, runs the sweep against it (so data deleted since the backup is deleted again, spec 5.8) and checks it. The first drill is an owner step after deploy (agents never deploy); its date is recorded in the runbook.
- **Legal pages** are React components shared by the static site (`/privacy`, `/terms`, `/dpa`, `/subprocessors`, prerendered) and the app (`/legal/:doc`, so sign-up can link to the DPA without knowing the site's address). Every page starts with a placeholder warning; the legal entity, country and contact are bracketed placeholders (spec 10 is still open). The storage region comes from `VITE_DATA_REGION` (deploy passes `SKILLCHECK_REGION`; app builds default to `europe-west1`, the Terraform default).
- **Question edits:** the edit dialog says "Changes apply to attempts that start after you save. Attempts already started or submitted keep the version they started with and are not re-scored."
- **Plan 4 follow-up "Date fields" is dropped:** the templates no longer have a date field.
- **End-to-end test** runs Playwright against the real API (Testcontainers Postgres, in-memory mailer readable through a route registered only by the test server) serving the built web app; one command, `pnpm e2e`, also run in CI.

## Global Constraints

- Node 22 LTS, TypeScript `strict: true`, ES modules, pnpm 9 workspaces. No JavaScript files in `apps/` or `packages/` except generated output.
- **The repo is public.** No secrets, project IDs, billing IDs, real emails or personal data in code, tests or docs. Test data uses `example.test` addresses; Terraform tests use `test-project`.
- Commits: Conventional Commits without a ticket prefix, run from the repo root as `git -c user.name=sciobanu -c user.email=5318270+sciobanu@users.noreply.github.com commit -m "<subject>" --trailer "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" --trailer "Claude-Session: https://claude.ai/code/session_01GppsBiu1LQYUrTyYY3suMT"`; one git command per call; never push or deploy.
- User-facing name **Vettora**; package names stay `@skillcheck/*`; interface language English; copy as quoted in this plan.
- Every new table holding company data has `workspace_id` with `ENABLE` + `FORCE ROW LEVEL SECURITY` and a policy in `rls.sql` in the existing style. Only `workspace_activity` (no personal data) gets a platform read policy.
- All times in API responses are epoch milliseconds from `app.now()`.
- Candidates never receive answer keys (`correctAnswers`, `points`, `answerExplanation`, `hrOnly`); evaluation routes are member-only. Emails never contain answers.
- Logs never contain link tokens, email addresses, answers or request bodies.
- Migrations are generated with `pnpm --filter @skillcheck/api drizzle-kit generate --name <name>`; numbering continues at `0005`.

## Review Focus

1. **A candidate name, field value or note that starts with `=`, `+`, `-` or `@`** should open in a spreadsheet as text, not run as a formula. *Test: Task 2 `csv cells that start like a formula are neutralized`.*
2. **A logo file whose name says `.png` but whose bytes are SVG, HTML or anything else** should be refused and never served. *Test: Task 4 `a logo whose bytes aren't PNG, JPEG or WebP is refused`.*
3. **The retention sweep running while a candidate is mid-assessment, or running twice** should never delete a candidate with an attempt in progress, and the second run deletes nothing more. *Test: Task 10 `retention never deletes a candidate in progress and is idempotent`.*
4. **"Delete everything about this email" typed in another case** (`Bea@Example.TEST`) should still delete the candidate stored as `bea@example.test`. *Test: Task 10 `erase by email ignores case`.*
5. **A server error on a candidate link** should leave no link token and no answers in the logs that go to Error Reporting. *Test: Task 12 `an error on a take route logs no token and no answers`.*

---

### Task 1: Reviews and evaluation views on the server

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/db/rls.sql`, `apps/api/src/candidates/service.ts` (export `catchUpWorkspace`), `apps/api/src/app.ts`
- Create: `apps/api/drizzle/0005_reviews.sql` (+ snapshot, journal), `apps/api/src/evaluations/service.ts`, `apps/api/src/evaluations/routes.ts`, `packages/engine/src/activity.ts` (+ export in `index.ts`)
- Test: `apps/api/test/evaluations.test.ts`, `apps/api/test/isolation.test.ts`, `packages/engine/test/activity.test.ts`

**Interfaces:**
- `reviews`: `attemptId` (`attempt_id`, uuid, primary key, FK attempts `onDelete: "cascade"`), `workspaceId` (FK, not null, indexed), `decision` text enum `advance | hold | reject` not null, `note` text not null default `''`, `decidedBy` (`decided_by`, FK users, not null), `decidedAt` (`decided_at`, timestamptz, not null). Policy `rv_all` like `at_all`.
- Engine: `activitySummary(events: { t: number; k: "leave" | "return" | "copy" | "paste" }[], end: number): { leaves: number; awayMs: number; copies: number; pastes: number }` — `awayMs` sums each `leave` to the next `return` (or `end`).
- `Decision = "advance" | "hold" | "reject"`; `ReviewView = { decision: Decision; note: string; decidedBy: string /* member's name */; decidedAt: number }`.
- `EvaluationRow = { invitationId; candidate: { id; name; email; extraTime: 0 | 25 | 50 | 100 }; status: "not_started" | "in_progress" | "submitted" /* newest attempt */; attempts: number; attemptId: string | null /* latest submitted */; score: { total; max; result: "ok" | "warn" | "fail" | null } | null; sections: { id: string; points: number; max: number }[]; review: ReviewView | null; startedAt: number | null; submittedAt: number | null; timeSpentMs: number | null; autoSubmitted: boolean; timeFactor: number; activity: ReturnType<typeof activitySummary> | null; fields: { title: string; value: string }[] }` (everything after `attemptId` describes the latest submitted attempt; null/empty without one).
- `GET /api/projects/:projectId/evaluations` → `{ project: { id; name; totalTimeMinutes: number | null; sectionIds: string[] }; rows: EvaluationRow[] }`, rows ordered by candidate name; runs `catchUpWorkspace` first. 404 "Project not found." for another workspace's or a malformed id.
- `EvaluationDetail = { attemptId; invitationId; project: { id; name }; candidate: { id; name; email; extraTime }; status: "in_progress" | "submitted"; drawn: AssessmentFile; answers: Record<string, string[]>; flags: string[]; qtimes: Record<string, number>; events: { t; k; s }[]; fields; clock: { startedAt: number; submittedAt: number | null; autoSubmitted: boolean; timeFactor: number; sectionTimes: Record<string, number>; timedOut: string[] }; grade: GradeResult | null /* null while in progress */; review: ReviewView | null; previous: { attemptId; startedAt; submittedAt: number | null; score: EvaluationRow["score"] }[] /* the invitation's other attempts, newest first */; canRetake: boolean /* latest attempt submitted and no retake waiting */ }`.
- `GET /api/evaluations/:attemptId` → `EvaluationDetail` (404 "Result not found.").
- `PUT /api/evaluations/:attemptId/review` body `{ decision: Decision; note: string (max 2000, trimmed) }` → `ReviewView` (upsert; `decidedBy` = caller, `decidedAt` = now); 409 "This attempt isn't submitted yet." while in progress. `DELETE /api/evaluations/:attemptId/review` → 204 (no row is fine).
- `catchUpWorkspace(tx: Tx, now: number): Promise<void>` exported from `candidates/service.ts` unchanged.

- [ ] **Step 1: Write the failing tests.** `activity.test.ts`: `counts leaves, copies and pastes and sums the time away`; `a leave without a return counts until the end`. `isolation.test.ts`: `reviews: a workspace context sees and writes only its own rows`, `reviews: inserting a row for another workspace is refused`, `reviews: deleting an attempt deletes its review`. `evaluations.test.ts` (use `takeKit`): `the list has one row per invitation with status, score and sections`; `the list submits attempts whose time ran out`; `a retake in progress shows in progress with the last submitted score`; `the detail includes answer keys, grade, activity and previous attempts`; `saving a decision records who and when, and saving again overwrites it`; `a decision on an attempt in progress is refused`; `clearing a decision removes it`; `another workspace's project or attempt is not found` (404s); `a note longer than 2000 characters is refused`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/engine test` and `pnpm --filter @skillcheck/api test -- evaluations isolation`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; generate the migration with `--name reviews`; grade each submitted attempt with `gradeAttempt(drawn, answers)`.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/engine test`, `pnpm --filter @skillcheck/api test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): reviews and evaluation views`.

### Task 2: Evaluations tab, detail page, decisions and CSV

**Files:**
- Create: `apps/web/src/pages/evaluations/EvaluationsTab.tsx`, `apps/web/src/pages/evaluations/EvaluationPage.tsx`, `apps/web/src/pages/evaluations/csv.ts`, `apps/web/src/pages/evaluations/labels.ts`, `apps/web/src/ui/ConfirmDialog.tsx`
- Modify: `apps/web/src/api.ts`, `apps/web/src/App.tsx` (route `/app/evaluations/:attemptId` inside the shell), `apps/web/src/pages/projects/ProjectPage.tsx` (tabs), `apps/web/src/pages/projects/QuestionDialog.tsx` (copy)
- Test: `apps/web/test/EvaluationsTab.test.tsx`, `apps/web/test/EvaluationPage.test.tsx`, `apps/web/test/evaluationsCsv.test.ts`, `apps/web/test/ProjectPage.test.tsx`

**Interfaces:**
- `api.ts`: `Decision`, `ReviewView`, `EvaluationRow`, `EvaluationDetail` mirrored; `getEvaluations(projectId)`, `getEvaluation(attemptId)`, `saveReview(attemptId, { decision, note })`, `clearReview(attemptId)`.
- `labels.ts`: `RESULT_LABEL = { ok: "Meets thresholds", warn: "Review", fail: "Below thresholds" }`, `DECISION_LABEL = { advance: "Advance", hold: "Hold", reject: "Reject" }` (the prototype's words).
- `ConfirmDialog({ title, text, confirmLabel, danger?, onConfirm, onClose })` built on `ui/Dialog.tsx`.
- **Project page:** a tablist "Evaluations" / "Assessment" kept in `?tab=` (default Evaluations when the project has a file, else Assessment); the existing content is the Assessment tab.
- **Evaluations tab** (prototype `evaluationsTab`): empty states "Upload the assessment first" and "No candidates invited yet" ("Invite candidates from the Candidates page."); tiles Submitted "{n} / {rows}", Average score "{p}%", Average time spent (`dur`, "limit {min}:00"), Meet thresholds "{n} / {submitted}", Decided "{n} / {submitted}"; search "Search candidates" (name or email); selects Status (Any status / Submitted / In progress / Not started), Result (Any result / Meets thresholds / Review / Below thresholds), Decision (Any decision / Not decided / Advance / Hold / Reject); sortable Candidate, Score (by percentage), Time spent, Submitted; columns as the prototype (Candidate, Status, Score "{total} / {max} {p}%", Result, Decision, Time spent with a "time out" chip and the extra-time chip, Activity "{n}× left" chip with the summary as title, Submitted); a submitted row opens the detail (click or Enter); "No candidates match" when filtered empty; "Download CSV" when any row is submitted.
- `csv.ts`: `evaluationsCsv(project, rows): string` with the prototype's columns, Username → Email: Candidate, Email, Status, Score, Max, Percent, Result, Decision, Notes, Time spent, Extra time, Auto-submitted, Left page, Time away, Started, Submitted, then "Section {id}" per `sectionIds`; `csvCell(v)` quotes on `",\n;` and prefixes `'` to a value starting with `=`, `+`, `-`, `@`, tab or carriage return. File `{slug(project)}-evaluations-{YYYY-MM-DD}.csv` with a UTF-8 BOM.
- **Detail page** (prototype `evalDetail`): back link to the project's Evaluations tab; name, assessment title; buttons "Download PDF" (Task 6; hidden until then), "Allow retake" (when `canRetake`; `ConfirmDialog` with the Plan 4 text, then status "{name} can take {project} again."); tiles Score (meter, %), Time spent ("limit {dur}{ (+{p}% extra time)}{ · submitted when time ran out}"), Result ("Provisional. Review the answers before deciding."), Submitted ("started {date}"); the decision form "Your decision" (radio group Advance / Hold / Reject, "Notes for the hiring team" max 2000, "Save decision", "Clear decision" when decided, "Last saved {date} by {name}." or "Not decided yet."); candidate fields; Thresholds (`grade.checks`); "Activity during the assessment" with the prototype's sentences and event list (time since start, "Left the page" / "Came back" / "Copied text" / "Pasted text", "· section {id}") and its caution text; Sections table (Points, Correct "{n} of {m}", Time used with "time out" from `clock.timedOut`, Time limit × factor); Answers per section (`<details>`): correct/incorrect, flagged chip, "time on question {dur}" from `qtimes`, answer, correct answer when wrong, explanation; "Previous attempts" list with date and score when any.
- **Question dialog:** replace "Candidates who already started keep the version they started with." with "Changes apply to attempts that start after you save. Attempts already started or submitted keep the version they started with and are not re-scored."

- [ ] **Step 1: Write the failing tests.** `evaluationsCsv.test.ts`: `writes the prototype's columns and one section column per section`; `csv cells that start like a formula are neutralized` (`=SUM(A1)`, `+1`, `-2`, `@x` → `'=SUM(A1)` …); `quotes commas, quotes and new lines`. `EvaluationsTab.test.tsx`: `shows the tiles and one row per candidate`; `search and the three filters narrow the rows`; `sorting by score toggles the direction`; `a submitted row opens the detail`; `download csv is offered only with a submitted row`. `EvaluationPage.test.tsx`: `shows score, time, result, sections and answers with the key`; `saving a decision sends it and shows who saved it`; `clear decision removes it`; `allow retake asks in the app dialog`; `activity lists the events with their section`; `the decision radios and notes have labels`. `ProjectPage.test.tsx`: `opens on evaluations when a file exists` and update existing cases to the Assessment tab; `the question dialog says edits apply to later attempts only`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces, reusing `dur`, `plural` (`pages/take/format.ts`) and `slug` (`pages/projects/download.ts`).
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/web test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): evaluations list, detail, decisions and CSV`.

### Task 3: Status column on the Candidates page

**Files:**
- Modify: `apps/api/src/candidates/service.ts` (`InvitationView.decision`), `apps/web/src/api.ts`, `apps/web/src/pages/candidates/CandidatesPage.tsx`, `apps/web/src/pages/candidates/CandidateDialog.tsx` ("+25 %" → "+25%")
- Create: `apps/web/src/pages/candidates/status.ts`
- Test: `apps/api/test/candidates.test.ts`, `apps/web/test/candidateStatus.test.ts`, `apps/web/test/CandidatesPage.test.tsx`

**Interfaces:**
- `InvitationView` gains `decision: Decision | null` — the review of the latest submitted attempt; `invitationViews` reads the reviews of those attempts in one query.
- `status.ts`: `CandidateStatus = "in_progress" | "to_review" | "expired" | "invited" | "advance" | "hold" | "reject" | "not_invited"`; `STATUS_ORDER: CandidateStatus[]` in that order (most urgent first); `STATUS_LABEL = { in_progress: "In progress", to_review: "To review", expired: "Expired", invited: "Invited", advance: "Advanced", hold: "On hold", reject: "Rejected", not_invited: "Not invited" }`; `invitationStatus(i: InvitationView): Exclude<CandidateStatus, "not_invited">` (rules in Decisions); `candidateStatus(c: CandidateView): { status: CandidateStatus; label: string /* "To review · 7/10" adds the score */; title: string /* one line per invitation: "{project}: {label}{ (email not sent)}" */ }` picking the earliest status in `STATUS_ORDER`.
- Candidates page: a "Status" column after Email (a chip with `title`); a select "Status" (`aria-label="Filter by status"`, options "Any status" plus the eight labels) next to the search, combined with it. "Allow retake" and "Cancel invitation" and "Delete" use `ConfirmDialog` (Task 2) instead of `window.confirm`, same texts (Plan 4 follow-up "Allow retake confirm").

- [ ] **Step 1: Write the failing tests.** `candidates.test.ts`: `an invitation shows the decision of its latest submitted attempt` (decide, then a retake submitted without a decision → `decision` null). `candidateStatus.test.ts`: one case per mapping rule; `picks the most urgent of several invitations` (in progress beats to review beats expired beats invited beats advanced beats on hold beats rejected); `no invitations is not invited`; `the title lists every project`. `CandidatesPage.test.tsx`: `shows the status with the score for to review`; `the status filter narrows the table`; `allow retake asks in the app dialog`; `extra time is written without a space`.
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: candidate status column and filter`.

### Task 4: Workspace settings and branding on the server

**Files:**
- Create: `apps/api/src/workspaces/settings.ts`, `apps/api/src/workspaces/logo.ts`
- Modify: `apps/api/src/workspaces/routes.ts`, `apps/api/src/auth/routes.ts` (`/api/me`), `apps/api/src/attempts/service.ts` (`TakeView`), `apps/api/src/candidates/invitations.ts`, `apps/api/src/email/templates.ts`
- Test: `apps/api/test/settings.test.ts`, `apps/api/test/begin.test.ts`, `apps/api/test/templates.test.ts`, `apps/api/test/invitations.test.ts`

**Interfaces:**
- `WorkspaceSettings = { name: string; brandColor: string; logoUrl: string | null; privacyNotice: string /* "" = default */; defaultPrivacyNotice: string; retentionMonths: number; isOwner: boolean }`.
- `GET /api/settings` (member) → `WorkspaceSettings`. `PATCH /api/settings` (owner; 403 "Only the owner can do this.") body `{ name?: name /* auth/routes.ts */; brandColor?: /^#[0-9a-f]{6}$/i; privacyNotice?: string (trimmed, max 3000); retentionMonths?: integer 1–24 }` → `WorkspaceSettings`.
- `logo.ts`: `MAX_LOGO_BYTES = 200 * 1024`; `parseLogo(dataUrl: string, width: number, height: number): StoredLogo` where `StoredLogo = { type: "image/png" | "image/jpeg" | "image/webp"; data: string; width: number; height: number; hash: string /* first 16 hex of SHA-256 */ }`; refuses another type or bytes that don't start with the type's signature (PNG `89 50 4E 47 0D 0A 1A 0A`, JPEG `FF D8 FF`, WebP `RIFF????WEBP`) with 400 "This file isn't a PNG, JPEG or WebP image.", and more than 200 KB with 413 "The logo can be at most 200 KB."; `logoUrl(workspaceId: string, logo: StoredLogo | null): string | null` → `/api/logos/{workspaceId}/{hash}`.
- `PUT /api/settings/logo` (owner) body `{ dataUrl: string; width: int 1–4096; height: int 1–4096 }` → `WorkspaceSettings`; `DELETE /api/settings/logo` (owner) → `WorkspaceSettings`.
- `GET /api/logos/:workspaceId/:hash` (public) → the bytes with `Content-Type` = stored type, `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`; 404 when the workspace, logo or hash doesn't match.
- `/api/me` `workspaces[]` gain `brandColor`, `logoUrl`. `TakeView` gains `brandColor`, `logoUrl`.
- `candidateInvite(...)` gains a last parameter `logoUrl: string | null` (absolute, `appUrl + path`): the HTML starts with `<img src="…" alt="{workspace}" height="40">` when set; the text version is unchanged.

- [ ] **Step 1: Write the failing tests.** `settings.test.ts`: `a member reads the settings`; `the owner changes name, colour, notice and retention`; `a member who isn't the owner can't change settings` (403); `out-of-range retention and a malformed colour are refused`; `the owner uploads a logo and it is served with a long cache`; `a logo whose bytes aren't PNG, JPEG or WebP is refused` (an SVG and an HTML text sent as `image/png`); `a logo over 200 KB is refused`; `a logo url with a wrong hash is not found`; `removing the logo stops serving it`; `another workspace's settings are unaffected`. `begin.test.ts`: `the take view carries the brand`. `templates.test.ts`: `the invitation email shows the logo when there is one`. `invitations.test.ts`: `invitation emails link the workspace logo`.
- [ ] **Step 2:** Run the four files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; writes run in `withWorkspace` with the owner check from `memberships.isOwner`.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): workspace settings, logo and brand`.

### Task 5: Settings page and the brand in the web app

**Files:**
- Create: `apps/web/src/pages/settings/SettingsPage.tsx`, `apps/web/src/pages/settings/readLogo.ts`
- Modify: `apps/web/src/api.ts`, `apps/web/src/App.tsx` (route `settings`), `apps/web/src/shell/AppShell.tsx` (nav item "Settings", brand colour, logo), `apps/web/src/pages/TakePage.tsx`, `apps/web/src/pages/take/Hero.tsx`, `apps/web/src/pages/take/Intro.tsx`, `apps/web/src/pages/take/TestPage.tsx`, `apps/web/src/pages/projects/PreviewPage.tsx`
- Test: `apps/web/test/SettingsPage.test.tsx`, `apps/web/test/AppShell.test.tsx`, `apps/web/test/TakePage.test.tsx`

**Interfaces:**
- `api.ts`: `WorkspaceSettings`; `Workspace` gains `brandColor`, `logoUrl`; `TakeView` gains `brandColor`, `logoUrl`; `getSettings()`, `updateSettings(patch)`, `uploadLogo({ dataUrl, width, height })`, `removeLogo()`.
- `readLogo(file: File): Promise<{ dataUrl: string; width: number; height: number }>` rejects with "Choose a PNG, JPEG or WebP image." or "The logo can be at most 200 KB." before uploading; size from `createImageBitmap`.
- **Settings page** (prototype `settingsView`), heading "Settings", intro "Your brand on the candidate pages, the invitation emails and the PDF reports.": section "Brand" — "Organisation name", "Brand colour" (the prototype's seven swatches `#0b57d0 #00897b #2e7d32 #e65100 #d81b60 #6a1b9a #37474f` as `aria-pressed` buttons plus a colour input "Custom colour"; hint "The app builds all its colours from this one, in light and dark mode."), "Logo" (preview, "Upload logo" / "Replace logo", "Remove"; hint "PNG, JPEG or WebP, up to 200 KB. Wide logos work best."), a live preview using `Hero`; section "Privacy notice" ("Candidates must accept this before they start. Leave it empty to use the standard notice.", the default as placeholder); section "Candidate data" ("Keep candidate data for" select 1–24 "{n} month(s) after their last activity", hint "Older candidate data is deleted automatically every day."); "Save settings" / "Discard changes". A member who isn't the owner sees the values read-only and "Only the workspace owner can change these settings." Tasks 8 and 10 add sections to this page.
- Admin shell applies `current.brandColor` (instead of `DEFAULT_BRAND`) and shows the logo in the rail when set (`alt` = workspace name). Candidate pages and the preview apply `take.brandColor` / the workspace's colour and show the logo in `Hero`.

- [ ] **Step 1: Write the failing tests.** `SettingsPage.test.tsx`: `the owner saves name, colour, notice and retention`; `picking a swatch updates the preview`; `uploading a logo sends it and shows it`; `a non-image or too large logo is refused before upload`; `a member who isn't the owner sees read-only settings`; `every input has a label`. `AppShell.test.tsx`: `applies the workspace brand colour and logo`. `TakePage.test.tsx`: `the intro shows the workspace logo and colour`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/web test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): settings page and workspace branding`.

### Task 6: In-browser PDF report

**Files:**
- Create: `apps/web/src/pages/evaluations/pdf.ts`
- Modify: `apps/web/package.json` (`jspdf`), `apps/web/vite.config.ts` (`server.fs.allow` for the repo's `fonts/`), `apps/web/src/pages/evaluations/EvaluationPage.tsx`
- Test: `apps/web/test/pdf.test.ts`, `apps/web/test/EvaluationPage.test.tsx`

**Interfaces:**
- `PdfBrand = { name: string; color: string; logo: { dataUrl: string; width: number; height: number } | null }`.
- `buildEvaluationPdf(jspdf: typeof import("jspdf"), d: EvaluationDetail, brand: PdfBrand, fonts: [regular: string, bold: string, mono: string] | null, now: number): jsPDF` — a port of the prototype's `buildPdf` (index.html, "PDF report"): brand band in `palette(brand.color).pr`, logo top right, "Candidate evaluation · {name}", candidate name, assessment title, "Project: {project}", four tiles (Score, Time spent, Result, Decision), candidate fields, Submitted, Activity, Reviewer notes, Thresholds, Sections table, Answers with the key, footer "{candidate} - {title}", "Page {i} of {n}", "Generated {date}. Provisional result: review the answers before deciding.". Without fonts it falls back to Helvetica with the prototype's `latTxt` replacement.
- `downloadEvaluationPdf(d: EvaluationDetail, brand: PdfBrand): Promise<void>` loads `jspdf` with `import()` and the three Noto fonts from `/fonts/*.ttf` via `?url` imports (base64), saves `{slug(candidate)}-{slug(project)}-evaluation.pdf`. The detail page button shows "Preparing…" while busy and on failure "The PDF couldn't be created. Check your connection and try again."

- [ ] **Step 1: Write the failing tests.** `pdf.test.ts` (with `compress: false` output as string): `the pdf has the header, tiles, sections and answers`; `every page has the page count footer`; `without fonts, non-Latin text is replaced instead of failing`; `the logo is drawn when the brand has one`. `EvaluationPage.test.tsx`: `download pdf shows preparing and saves the file` (mock `downloadEvaluationPdf`).
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; the brand comes from `useMe` (current workspace), the logo fetched from `logoUrl` as a data URL.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/web test`, `pnpm typecheck` and `pnpm build` (the PDF code is in its own chunk). Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): evaluation PDF in the browser`.

### Task 7: Candidate-page follow-ups from Plan 4

**Files:**
- Modify: `apps/web/src/pages/take/ThankYou.tsx`, `apps/web/src/pages/take/useAttempt.ts`, `apps/web/src/pages/take/activity.ts`, `apps/web/src/pages/take/TestPage.tsx`, `apps/web/src/pages/take/Intro.tsx`, `apps/web/src/pages/TakePage.tsx`, `apps/web/src/api.ts` (`sendEvents` with `keepalive`)
- Test: `apps/web/test/TakePage.test.tsx`, `apps/web/test/useAttempt.test.ts`, `apps/web/test/TestPage.test.tsx`

**Interfaces and behaviour:**
- `request` gains an optional `init?: { keepalive?: boolean }`; `sendEvents(token, events, { keepalive: true })` on page hide.
- `lateNotice` results are appended: a second late batch adds its question numbers to the shown notice instead of replacing it.
- Thank-you page: sends device-saved answers like the test page (on `online` and every 5 s until the queue is empty) and shows the late-answer notice for any refused; if the take view fails to load it shows "Your answers were submitted. You can close this page." instead of "Loading…".
- Retake within the grace minute: before showing a new intro, `TakePage` sends the earlier attempt's device-saved answers (`sendStored`) and then clears them.
- Keys 1–9: a click anywhere in a question card focuses the card.
- Clean-ups in these files: the device queue is read once (lazy `useRef` initialiser); the intro's sections are keyed by index; `TakePage` has an explicit `unavailable` branch instead of the type cast.

- [ ] **Step 1: Write the failing tests.** `TakePage.test.tsx`: `thank-you sends answers left on the device and names late ones`; `thank-you retries sending when back online`; `thank-you shows a fallback when the take view fails`; `a retake sends the earlier attempt's saved answers before the intro`; `unavailable shows its message`. `useAttempt.test.ts`: `a second late notice adds its questions`; `reads the device queue once`. `TestPage.test.tsx`: `clicking a question card lets keys 1–9 choose`; `page hide sends events with keepalive`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as above.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/web test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `fix(web): candidate page follow-ups from Plan 4`.

### Task 8: The sweep job and submission emails

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/attempts/service.ts` (`submitAttempt` notifies), `apps/api/src/workspaces/settings.ts`, `apps/api/src/workspaces/routes.ts`, `apps/api/src/email/templates.ts`, `apps/api/build.ts` (entry `src/sweep.ts`), `apps/api/package.json` (script `sweep`), `apps/web/src/api.ts`, `apps/web/src/pages/settings/SettingsPage.tsx`, `infra/main.tf` (API `cloudscheduler.googleapis.com`), `infra/iam.tf`, `infra/outputs.tf`, `infra/tests/skillcheck.tftest.hcl`, `scripts/deploy.sh`, `scripts/test-deploy.sh`
- Create: `apps/api/drizzle/0006_submission_emails.sql` (+ snapshot, journal), `apps/api/src/attempts/notify.ts`, `apps/api/src/jobs/sweep.ts`, `apps/api/src/sweep.ts`, `infra/jobs.tf`
- Test: `apps/api/test/notify.test.ts`, `apps/api/test/sweep.test.ts`, `apps/api/test/settings.test.ts`, `apps/web/test/SettingsPage.test.tsx`

**Interfaces:**
- Schema: `attempts.submissionNotifiedAt` (`submission_notified_at`, timestamptz, nullable); `memberships.notifySubmissions` (`notify_submissions`, boolean, not null, default true).
- `submissionReceived(workspaceName, candidateName, projectName, score: { total: number; max: number }, autoSubmitted: boolean, link: string): EmailContent` — subject "{candidate} submitted {project}", text "{candidate} submitted the {project} assessment{ when the time ran out}. Score: {total} / {max}.", action "Open the result", outro "You get this email as a member of {workspace}. You can switch these emails off in Settings."; link `{appUrl}/app/evaluations/{attemptId}`.
- `notifySubmission(deps: { db: Db; mailer: Mailer; appUrl: string; now: () => number; log: JobLog }, workspaceId: string, attemptId: string): Promise<number>` — in the workspace, claims the attempt with `UPDATE … SET submission_notified_at = now WHERE id = … AND status = 'submitted' AND submission_notified_at IS NULL RETURNING`, then mails each member with `notify_submissions` separately (a failure is logged by code only); returns the number sent. `submitAttempt` calls it after its transaction, best effort.
- `runSweep(deps: SweepDeps): Promise<SweepReport>` in `jobs/sweep.ts`; `SweepDeps` as `notifySubmission`'s deps; `SweepReport = { workspaces: number; submitted: number; notified: number; deleted: number }`. It lists workspaces with `status <> 'deleted'` through `withPlatform`, then per workspace in its own `withWorkspace` transaction: `catchUpWorkspace` (count the ones it submits), and after commit `notifySubmission` for each submitted attempt with `submission_notified_at` null and `clock.submittedAt` within the last 24 h. A failing workspace is logged and the others continue; the job exits 1 if any failed. Task 10 adds retention deletion and `deleted`.
- `JobLog = { info(fields: object, message: string): void; error(fields: object, message: string): void }` (in `notify.ts`); the server passes `app.log`.
- `src/sweep.ts`: entry for `node dist/sweep.js` — `loadConfig`, `createDb(..., { max: 2 })`, `SmtpMailer`, a `JobLog` writing one JSON line per entry to stdout (`severity`, `message`, fields), runs once, logs the report, closes the pool.
- `GET /api/settings` gains `notifySubmissions` (the caller's own); `PUT /api/settings/notifications` (any member) body `{ submissions: boolean }` → `{ submissions: boolean }`. Settings page section "Your notifications": checkbox "Email me when a candidate submits".
- Terraform `jobs.tf`: `google_cloud_run_v2_job.sweep` (`skillcheck-sweep`, service account `run`, command `["node", "dist/sweep.js"]`, the server's env and secret references minus `WEB_DIST`, `TRUST_PROXY`, `PLATFORM_ADMIN_EMAILS`, Cloud SQL volume, `max_retries = 1`, `timeout = "900s"`, image ignored like the migrate job); `google_service_account.scheduler` (`skillcheck-scheduler`); `google_cloud_run_v2_job_iam_member` giving it `roles/run.invoker` on the sweep job only; `google_cloud_scheduler_job.sweep` (`schedule = "0 * * * *"`, `time_zone = "Etc/UTC"`, `region = var.region`, POST `https://run.googleapis.com/v2/projects/${var.project_id}/locations/${var.region}/jobs/skillcheck-sweep:run` with `oauth_token { service_account_email = scheduler }`). Output `sweep_job`. `deploy.sh` updates the sweep job's image like the migrate job's.

- [ ] **Step 1: Write the failing tests.** `notify.test.ts`: `submitting emails every member once, without answers`; `a member who switched it off gets no email`; `a submission notified twice sends once` (parallel calls); `one failed email doesn't stop the others`. `sweep.test.ts`: `the sweep submits attempts whose time ran out and emails their members`; `the sweep doesn't email submissions older than a day`; `the sweep skips deleted workspaces and reaches blocked ones`; `a second sweep does nothing more`. `settings.test.ts`: `a member switches their own submission emails`. `SettingsPage.test.tsx`: `the notification switch saves`. `skillcheck.tftest.hcl`: `sweep_job_runs_hourly_as_the_scheduler`, `scheduler_may_only_run_the_sweep_job`, `sweep_job_reads_only_server_secrets`. `test-deploy.sh`: the stubbed `gcloud` log shows the sweep job's image update.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- notify sweep settings`, `terraform -chdir=infra test`, `scripts/test-deploy.sh`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; generate the migration with `--name submission_emails`.
- [ ] **Step 4:** Run `pnpm test`, `pnpm typecheck`, `pnpm build` (dist has `sweep.js`), `terraform -chdir=infra fmt -check -recursive`, `terraform -chdir=infra test`, `scripts/test-deploy.sh`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: hourly sweep job and submission emails`.

### Task 9: Legal pages on the site and in the app

**Files:**
- Create: `apps/web/src/legal/LegalPage.tsx`, `apps/web/src/legal/PrivacyPolicy.tsx`, `apps/web/src/legal/TermsOfService.tsx`, `apps/web/src/legal/DataProcessingAgreement.tsx`, `apps/web/src/legal/SubProcessors.tsx`, `apps/web/src/legal/region.ts`, `apps/web/src/site/pages.tsx`, `apps/web/src/pages/LegalRoute.tsx`
- Modify: `apps/web/src/site/entry-server.tsx`, `apps/web/src/site/main.tsx`, `apps/web/vite.site.config.ts`, `apps/web/vite.config.ts`, `apps/web/src/pages/landing/Landing.tsx` (footer column "Legal"), `apps/web/src/App.tsx` (route `/legal/:doc`), `scripts/deploy-site.mjs` (`cleanUrls: true`), `scripts/deploy-site.test.mjs`, `scripts/deploy.sh` (`VITE_DATA_REGION`), `Dockerfile` (`ARG VITE_DATA_REGION=europe-west1`), `.github/workflows/ci.yml` (site build env)
- Test: `apps/web/test/legal.test.tsx`, `apps/web/test/Landing.test.tsx`, `apps/web/test/site.test.ts`

**Interfaces:**
- `regionLabel(region: string): string` — `europe-west1` → "Belgium (Google Cloud europe-west1), in the European Union"; a few other EU regions likewise (`europe-west3` Frankfurt, `europe-west4` Netherlands, `europe-north1` Finland, `europe-west9` Paris); anything else → "Google Cloud region {region}".
- `LegalPage({ title, updated, children })` renders the warning first: "Placeholder. This text has not been reviewed by a lawyer and is not in force yet." Every page names the operator as "[Legal entity]", "[Country]" and contact "[contact address]".
- Content (one paragraph or list per item, plain English): **Privacy policy** — who we are; admin account data (name, email, password hash, sessions) with Vettora as controller; candidate data processed for companies as processor (see the DPA); where data is stored (`regionLabel(import.meta.env.VITE_DATA_REGION)`), encrypted in transit and at rest; retention (accounts until deleted; candidate data per the company's 1–24 months; backups up to 30 days); rights and how to use them; sub-processors link; changes. **Terms of service** — early access and free, the monthly cap, acceptable use, the customer's responsibility for its candidates' data and notice, no warranty, suspension and deletion, "[governing law]". **DPA** — roles, instructions, confidentiality, security (encryption, row-level isolation, access limited to operators who can't see answers), sub-processors and notice of changes, help with requests (delete a candidate or an email address), deletion on workspace deletion and after the retention period, backups expire within 30 days and a restored backup has the deletion re-run before use, breach notice "[within N hours]", audits "[to agree]". **Sub-processors** — a table: Google Cloud (hosting, database, logs, error reporting, monitoring; the region), Firebase Hosting (the public website only; no candidate data), "[Email provider]" (sending emails: names, email addresses, links; "[location]").
- `site/pages.tsx`: `SITE_PAGES = [{ path: "/", title: "Vettora …" (as now), render }, { path: "/privacy", title: "Privacy policy · Vettora" }, { path: "/terms", title: "Terms of service · Vettora" }, { path: "/dpa", title: "Data-processing agreement · Vettora" }, { path: "/subprocessors", title: "Sub-processors · Vettora" }]`; `pageFor(path: string)`. `entry-server.tsx` exports `render(path: string): string`; the prerender plugin writes `index.html`, `privacy.html`, `terms.html`, `dpa.html`, `subprocessors.html` (title replaced per page) and lists all five in `sitemap.xml`; `main.tsx` hydrates `pageFor(location.pathname)`. A production site build also requires `VITE_DATA_REGION`; the app build defaults it to `europe-west1`.
- Landing footer gains "Legal": Privacy policy, Terms of service, Data-processing agreement, Sub-processors (site paths). The app route `/legal/:doc` (`privacy | terms | dpa | subprocessors`, else redirect to `/app`) renders the same components.

- [ ] **Step 1: Write the failing tests.** `legal.test.tsx`: `every legal page starts with the placeholder warning`; `the privacy policy names the storage region`; `an unknown region is named as it is`; `/legal/dpa renders the agreement in the app`. `Landing.test.tsx`: `the footer links the four legal pages`. `site.test.ts`: `render returns each page for its path`. `deploy-site.test.mjs`: `the hosting config uses clean urls`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test` and `node --test scripts/deploy-site.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm test`, `pnpm typecheck`, and `VITE_APP_URL=https://app.example.test VITE_SITE_URL=https://example.test VITE_DATA_REGION=europe-west1 pnpm --filter @skillcheck/web build:site` (`dist-site` has the five pages and the sitemap lists them). Expected: all pass.
- [ ] **Step 5: Commit** `feat(site): legal placeholder pages and sub-processor list`.

### Task 10: Personal data: DPA acceptance, retention, erasure and deleting a workspace

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/auth/routes.ts`, `apps/api/src/auth/service.ts` (`signUp`), `apps/api/src/workspaces/routes.ts`, `apps/api/src/workspaces/service.ts`, `apps/api/src/candidates/routes.ts`, `apps/api/src/jobs/sweep.ts`, `apps/api/src/platform/service.ts` (`deleted` flag), `apps/web/src/api.ts`, `apps/web/src/pages/SignUp.tsx`, `apps/web/src/shell/AppShell.tsx`, `apps/web/src/pages/candidates/CandidatesPage.tsx`, `apps/web/src/pages/settings/SettingsPage.tsx`
- Create: `apps/api/drizzle/0007_data_protection.sql` (+ snapshot, journal), `apps/api/src/workspaces/dpa.ts`, `apps/api/src/candidates/retention.ts`
- Test: `apps/api/test/dpa.test.ts`, `apps/api/test/retention.test.ts`, `apps/api/test/erase.test.ts`, `apps/api/test/delete-workspace.test.ts`, `apps/api/test/auth.test.ts`, `apps/web/test/SignUp.test.tsx`, `apps/web/test/AppShell.test.tsx`, `apps/web/test/CandidatesPage.test.tsx`, `apps/web/test/SettingsPage.test.tsx`

**Interfaces:**
- Schema `workspaces`: `dpaAcceptedAt` (`dpa_accepted_at`), `dpaVersion` (`dpa_version`, text), `deletedAt` (`deleted_at`), all nullable. `DPA_VERSION = "2026-12-placeholder"` in `dpa.ts`.
- Sign-up body gains `acceptDpa: z.literal(true, "Accept the data-processing agreement to sign up.")`; `signUp` stores `dpaAcceptedAt = now`, `dpaVersion`. The form adds the required checkbox "I accept the [data-processing agreement] on behalf of my company." linking `/legal/dpa` in a new tab.
- `POST /api/workspaces/dpa` (owner) → `{ ok: true }`. `/api/me` `workspaces[]` gain `dpaAccepted: boolean`. The shell shows the owner, when false, the banner "{workspace} hasn't accepted the data-processing agreement yet." with the link "Read the agreement" and the button "Accept the agreement".
- `deleteExpiredCandidates(tx: Tx, workspaceId: string, now: number): Promise<number>` — one `DELETE … RETURNING` over the workspace's candidates per the Decisions rule, using `make_interval(months => retention_months)`; `runSweep` calls it per workspace and adds to `deleted`.
- `POST /api/candidates/erase` (member) body `{ email }` (the `email` schema from `auth/routes.ts`) → `{ ok: true }`, deleting the matching candidate if any. Candidates page: button "Delete by email" opening a dialog "Delete everything about an email address" with "Deletes the candidate with this email address, with their invitations, answers and decisions. This can't be undone. Copies in backups are gone within 30 days.", input "Email address", button "Delete everything", then status "Everything about {email} is deleted.".
- `DELETE /api/workspaces/current` (owner) body `{ confirmName: string }` → 204; 400 "Type the workspace name to confirm." when it differs. One transaction: delete candidates, projects, usage rows and memberships; set `status = 'deleted'`, `deletedAt`, `logo = null`, `privacyNotice = ''`. Settings page section "Delete workspace" (owner): "Deletes all projects, candidates, results and members of {workspace}. This can't be undone.", input "Type {workspace} to confirm", button "Delete workspace"; then `/app`.
- `PlatformCompany` gains `deleted: boolean`; deleted companies stay in the list marked "Deleted".

- [ ] **Step 1: Write the failing tests.** `auth.test.ts`: `sign-up needs the agreement and stores when it was accepted`. `dpa.test.ts`: `an older workspace's owner accepts the agreement`; `only the owner can accept it`. `retention.test.ts` (test clock): `a candidate quiet for longer than the retention is deleted with everything`; `a candidate with recent activity is kept`; `retention never deletes a candidate in progress and is idempotent`; `each workspace uses its own months`; `the sweep reports deleted candidates`. `erase.test.ts`: `erase by email ignores case`; `erasing an unknown email answers the same`; `erase doesn't reach another workspace`. `delete-workspace.test.ts`: `the owner deletes the workspace and its data`; `a wrong name is refused`; `a member who isn't the owner can't delete`; `members no longer see the deleted workspace`; `the platform list marks it deleted`. Web: `SignUp.test.tsx` `sign-up needs the agreement box`; `AppShell.test.tsx` `the owner sees the agreement banner until accepting`; `CandidatesPage.test.tsx` `delete by email asks and confirms`; `SettingsPage.test.tsx` `deleting the workspace needs its name`.
- [ ] **Step 2:** Run the API and web test files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; generate the migration with `--name data_protection`.
- [ ] **Step 4:** Run `pnpm test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: data-processing agreement, retention, erasure and workspace deletion`.

### Task 11: Funnel numbers for the owner

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/db/rls.sql`, `apps/api/src/projects/service.ts` (`uploadAssessment`, `createFromTemplate`), `apps/api/src/candidates/invitations.ts` (`deliver`), `apps/api/src/attempts/service.ts` (`catchUp`, `submitAttempt`), `apps/api/src/http/session.ts` (`requireMember`), `apps/api/src/platform/service.ts`, `apps/api/src/platform/routes.ts`, `apps/web/src/api.ts`, `apps/web/src/pages/platform/PlatformPage.tsx`
- Create: `apps/api/drizzle/0008_funnel.sql` (+ snapshot, journal), `apps/api/src/usage/milestones.ts`, `apps/api/src/platform/funnel.ts`
- Test: `apps/api/test/funnel.test.ts`, `apps/api/test/isolation.test.ts`, `apps/api/test/platform.test.ts`, `apps/web/test/PlatformPage.test.tsx`

**Interfaces:**
- Schema `workspaces`: `firstAssessmentAt`, `firstInviteAt`, `firstAssessedAt` (timestamptz, nullable). Table `workspace_activity`: `workspaceId` (FK, not null), `day` (date), primary key (`workspace_id`, `day`); RLS `wa_all` (workspace) and `pa_wa_read` (platform, SELECT only). The migration backfills the three milestones from `projects.uploaded_at`, `invitations.sent_at` and the attempts' `clock.submittedAt` (first `ALTER TABLE … NO FORCE ROW LEVEL SECURITY` on the tables it reads and writes; `rls.sql` forces them again right after).
- `milestones.ts`: `markMilestone(tx: Tx, workspaceId: string, m: "first_assessment" | "first_invite" | "first_assessed", now: number): Promise<void>` (`SET col = COALESCE(col, now)`); `recordActivity(db: Db, workspaceId: string, now: number): Promise<void>` (insert the UTC day, `ON CONFLICT DO NOTHING`, skipped when this process already recorded that workspace and day). Called on upload and template copy, on a delivered invitation, on a submission (both by time and by Submit), and in `requireMember` after the membership check (failure logged, never blocks the request).
- `FunnelCohort = { week: string /* Monday, YYYY-MM-DD, UTC */; signups: number; verified: number /* owner's email verified */; firstAssessment: number; firstInvite: number; firstAssessed: number; activeWeek4: number | null; activeWeek8: number | null /* null until the cohort's youngest workspace reached day 28 / 56 */; deleted: number }`. `funnel(tx: Tx, now: number, weeks = 26): Promise<FunnelCohort[]>` newest first, empty weeks included. `GET /api/platform/funnel` (platform admin) → `FunnelCohort[]`.
- `PlatformCompany` gains `lastActiveAt: number | null` (latest activity day; spec 5.9 "last activity").
- Platform page: section "Funnel by sign-up week" above the companies: columns Week of, Sign-ups, Verified, First assessment, First invitation, First candidate assessed, Active in week 4, Active in week 8, Deleted; cells "{n} ({p}%)" of sign-ups, "—" with title "Not reached yet" for null; the companies table gains "Last active".

- [ ] **Step 1: Write the failing tests.** `isolation.test.ts`: `workspace_activity: a workspace context sees only its own rows`, `workspace_activity: the platform setting reads but can't write`. `funnel.test.ts` (test clock): `milestones are set once, on first use`; `member requests record one activity row per day`; `cohorts count sign-ups, verified, milestones and deleted by sign-up week`; `active in week 4 counts activity in days 21–27 only`; `cohorts too young for week 4 or 8 show null`; `the funnel needs a platform admin` (403). `platform.test.ts`: `the company list shows the last active day`. `PlatformPage.test.tsx`: `shows the funnel with percentages and dashes`.
- [ ] **Step 2:** Run the files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; generate the migration with `--name funnel` and add the backfill to it by hand.
- [ ] **Step 4:** Run `pnpm test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: funnel numbers by sign-up week`.

### Task 12: Error monitoring, uptime check and the restore runbook

**Files:**
- Create: `apps/api/src/http/logging.ts`, `infra/monitoring.tf`, `docs/operations/restore.md`
- Modify: `apps/api/src/app.ts` (`AppDeps.logger`), `apps/api/src/http/errors.ts`, `apps/api/src/server.ts`, `apps/api/src/jobs/sweep.ts`, `infra/main.tf` (APIs `monitoring`, `logging`, `clouderrorreporting`), `infra/variables.tf` (`alert_email`), `infra/tests/skillcheck.tftest.hcl`, `scripts/deploy.sh` (`SKILLCHECK_ALERT_EMAIL`), `scripts/test-deploy.sh`
- Test: `apps/api/test/logging.test.ts`

**Interfaces:**
- `redactUrl(url: string): string` — `/api/take/<x>…` → `/api/take/:token…`, `/a/<x>…` → `/a/:token…`, a `token=` query value → `token=:token`.
- `loggerOptions(destination?: NodeJS.WritableStream)` → pino options: `messageKey: "message"`, `formatters.level` → `{ severity: label.toUpperCase() }`, `serializers.req` → `{ method, url: redactUrl(url) }`, no body, headers or cookies. `AppDeps.logger?: boolean | { destination: NodeJS.WritableStream }`.
- `errorReport(err: unknown): { "@type": "type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent"; stack_trace: string }`; the 500 handler logs `{ ...errorReport(err), url: redactUrl(req.url) }` and the sweep logs a failing workspace the same way (workspace id only).
- `monitoring.tf`: `variable "alert_email"` (default `""`); `google_monitoring_notification_channel.email` (count 1 when set); `google_monitoring_uptime_check_config.app` (HTTPS GET `/api/health` on the app host from `local.app_url`, every 300 s, expects 200); `google_monitoring_alert_policy.uptime` (the check failing for 10 minutes); `google_monitoring_alert_policy.errors` (log match `severity>=ERROR` on `resource.type="cloud_run_revision"` or `"cloud_run_job"` for the server and the sweep job, at most one notification per 5 minutes); both policies use the channel when it exists.
- `docs/operations/restore.md`: what is backed up (daily, 30 kept, point-in-time recovery, `infra/database.tf`); restore into a new instance with `gcloud sql instances clone` (point in time) or `gcloud sql backups restore` into a fresh instance; run `gcloud run jobs execute skillcheck-sweep --update-env-vars DB_HOST=/cloudsql/<restored connection name> --set-cloudsql-instances <restored connection name> --wait` before any use; checks (row counts of `workspaces`, `candidates`, `attempts` through the Cloud SQL Auth Proxy, the app's health with the restored database); switching over (point Terraform's instance at it or copy data back, with the trade-offs); clean-up; a "Drills" table (date, backup used, duration, result) with the first row "[owner: first drill after the Plan 5 deploy]". Placeholders `<project>`, `<region>` only.

- [ ] **Step 1: Write the failing tests.** `logging.test.ts`: `redactUrl hides link tokens`; `log lines use severity and message`; `an error on a take route logs no token and no answers` (register a throwing `PUT /api/take/:token/answers`-shaped test route, send answers, read the captured log); `request bodies are never logged`. `skillcheck.tftest.hcl`: `uptime_check_targets_the_health_endpoint`, `alerts_go_to_the_alert_email_when_set`, `no_notification_channel_without_an_alert_email`, `error_alert_covers_the_server_and_the_sweep_job`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- logging` and `terraform -chdir=infra test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; write the runbook.
- [ ] **Step 4:** Run `pnpm test`, `pnpm typecheck`, `terraform -chdir=infra fmt -check -recursive`, `terraform -chdir=infra validate`, `terraform -chdir=infra test`, `scripts/test-deploy.sh`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: error reporting, uptime alerts and restore runbook`.

### Task 13: End-to-end journey and launch notes

**Files:**
- Create: `apps/e2e/package.json` (`@skillcheck/e2e`, scripts `e2e: playwright test` and `typecheck`; no `test` script, so `pnpm test` skips it), `apps/e2e/tsconfig.json`, `apps/e2e/playwright.config.ts`, `apps/e2e/server.ts`, `apps/e2e/tests/journey.spec.ts`
- Modify: `package.json` (script `"e2e": "pnpm --filter @skillcheck/web build && pnpm --filter @skillcheck/e2e e2e"`), `.github/workflows/ci.yml` (job `e2e`), `README.md`
- Test: `apps/e2e/tests/journey.spec.ts`

**Interfaces:**
- `server.ts` (run with `tsx`): starts `postgres:16` with Testcontainers, `provisionDatabase`, `buildApp` with a `MemoryMailer`, `webDist` = `../web/dist`, `appUrl` = `http://localhost:4310`, a test clock that follows `Date.now()`; registers `GET /__e2e/mail?to=<email>` returning the latest mail to that address (`{ subject, text }`, 404 if none) — this route exists only in this file; listens on 4310; stops the container on SIGTERM.
- `playwright.config.ts`: Chromium only, `baseURL` `http://localhost:4310`, `webServer` `{ command: "tsx server.ts", url: "http://localhost:4310/api/health", timeout: 180_000, reuseExistingServer: !process.env.CI }`, traces on first retry, `retries: process.env.CI ? 1 : 0`.
- `journey.spec.ts`, one test with `test.step`s: sign up (company "Acme Hiring", `owner@example.test`, the agreement box) → open the verification link from `/__e2e/mail` → copy the "Customer support" template → add candidate "Bea Lane" `bea@example.test` and invite her → open her link from the mail in a new context → fill the details, tick consent, Begin → answer one question per section, Next section, Submit → "Thank you, Bea!" → back as the admin: the Candidates status shows "To review · …" → the project's Evaluations tab → open Bea → Advance with a note, Save → "Last saved … by …" → the Candidates status shows "Advanced"; the submission email reached the owner.
- CI job `e2e`: checkout, Node from `.nvmrc`, corepack, `pnpm install --frozen-lockfile`, `docker pull postgres:16`, `pnpm --filter @skillcheck/e2e exec playwright install --with-deps chromium`, `pnpm e2e`; upload `apps/e2e/test-results` on failure.
- README: the hosted-version summary adds reviewing, branding, retention and the legal placeholders; "Run the end-to-end test" (`pnpm e2e`, needs Docker); the deploy section adds the hourly sweep job, `SKILLCHECK_ALERT_EMAIL`, the region on the privacy page, the restore runbook, and that the legal texts must be reviewed by a lawyer before inviting companies; the plans list marks Plan 5 as built.

- [ ] **Step 1: Write the journey test** as above.
- [ ] **Step 2:** Run `pnpm e2e`. Expected: FAIL only where the setup is missing (no `apps/e2e` server yet).
- [ ] **Step 3:** Add the server, config, scripts, CI job and README.
- [ ] **Step 4:** Run `pnpm e2e`, `pnpm test`, `pnpm typecheck` and `pnpm build`. Expected: all pass.
- [ ] **Step 5: Commit** `test: end-to-end journey from sign-up to decision`.

## Plan 4 follow-ups

Closed here: all of "For Plan 5" (Task 7), "Allow retake confirm" (Task 3), "Keys 1–9" (Task 7), "+25 %" (Task 3), and the web clean-ups on the device queue, the intro's keys and the `unavailable` branch (Task 7). Dropped: "Date fields" (the templates no longer have a date field).

Still deferred (code this plan doesn't change): the shared "lock the attempts of this invitation" query, the constraint-name check on the unique violation and the composite foreign key on `attempts`; the stale-view guard comparing `serverNow`; per-question time counted twice on a resend; the preview's Skip, signed-out handling and timer clean-up; the engine test "accepts an answer at exactly the total deadline plus grace".
