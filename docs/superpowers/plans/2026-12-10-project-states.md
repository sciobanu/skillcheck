# Project states and evaluation charts – implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace a project's archived flag with six states (draft, ready, active, suspended, archived, deleted), redesign the Projects page and the project page header around them, and add charts to the evaluation detail page.

**Architecture:** A `status` column on `projects` with a small transition table in the API (`apps/api/src/projects/states.ts`); one admin-only endpoint applies an action. The candidate take flow, invitations and the hourly sweep read the status. The web lists all projects client-side (filter, search, pagination) and shows actions by state. Charts are plain HTML/CSS bars, no chart library.

**Tech stack:** Fastify 5, zod, Drizzle + Postgres (forced RLS), React 18 + TanStack Query, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md` (sections 5.3 Projects and 7 Data model are amended by Task 2). Design: `docs/design/2026-12-10-canvas/ProjectsByState.dc.html`, `ProjectStates.dc.html`, `ProjectStateHeaders.dc.html`, `Evaluation.dc.html`. The owner approved the design and these decisions on 2026-12-10.

## Global Constraints

- States: `draft`, `ready`, `active`, `suspended`, `archived`, `deleted`. Labels: Draft, Ready, Active, Suspended, Archived, Deleted.
- Transitions (action → from → to):
  - `activate`: ready → active
  - `suspend`: active → suspended
  - `resume`: suspended → active
  - `archive`: active, suspended → archived
  - `reactivate`: archived → active
  - `delete`: draft, ready, suspended, archived → deleted (never from active)
  - `restore`: deleted → the state it had before delete, only while `deletedAt` is less than 30 days ago
  - automatic: draft → ready when a valid assessment is stored (upload, question edit, template, duplicate with a file).
- Only Owner and Admin change a state (route `requireAdmin` + re-check in the service transaction). Members get 403 `Only admins can do this.`
- Wrong transition: 409 with the message from the table in Task 1.
- Only `active` projects accept new invitations, resends and retakes.
- Suspended: candidates who open their link see a paused message; an attempt already in progress can be finished. On `resume`, every invitation of the project whose `expiresAt` was later than `suspendedAt` gets `expiresAt += now − suspendedAt`.
- Archived and deleted: candidate links show "This assessment is closed." Archived projects are read-only (no edits, uploads or question edits) but their evaluations stay readable.
- Deleted projects are hidden everywhere except the All projects list; after 30 days the sweep erases them (the project row; invitations, attempts and reviews cascade; candidates stay).
- Keep the `archived` column during this release for the old revision that serves during the deploy; new code writes `archived = status in ('suspended','archived','deleted')` and never reads it. `todo.md` gets "drop projects.archived after 2026-12-17".
- No chart library; charts are HTML/CSS, every mark has a `title` hover text, and the existing Sections table stays as the table view.
- Copy is English, plain, sentence case. User-facing word is "organization", never "workspace".
- Commits as described in the SDD workspace's implementer-common.md.

## Review Focus

1. A Member calling the state endpoint or the old DELETE route must get 403 and change nothing.
2. Resume must not extend links that had already expired before the suspension.
3. A candidate mid-test when the project is suspended or archived must still be able to save and submit.
4. The migration must classify existing projects correctly under forced RLS (archived → archived, with assessment → active, else draft).
5. A deleted project must not leak through GET project, evaluations, candidate invitation views or the candidates page's invitable list.

---

### Task 1: Project status in the database and the API

**Files:**
- Modify: `apps/api/src/db/schema.ts` (projects), `apps/api/src/projects/service.ts`, `apps/api/src/projects/routes.ts`, `apps/api/src/projects/templates.ts` (only if needed)
- Create: `apps/api/drizzle/0011_project_status.sql` (+ meta snapshot/journal via drizzle-kit), `apps/api/src/projects/states.ts`
- Test: `apps/api/test/project-states.test.ts`; update `projects.test.ts`, `templates.test.ts`

**Interfaces:**
- Produces:
  - `type ProjectStatus = "draft"|"ready"|"active"|"suspended"|"archived"|"deleted"`
  - `type ProjectAction = "activate"|"suspend"|"resume"|"archive"|"reactivate"|"delete"|"restore"`
  - `ProjectSummary` gains `status`, `statusChangedAt: number`, `deletedAt: number|null`, `candidateCount: number`, `lastChangeAt: number` (max of createdAt, uploadedAt, statusChangedAt); drops `archived`.
  - `ProjectDetail` gains `status`, `statusChangedAt`, `suspendedAt: number|null`, `deletedAt: number|null`; drops `archived`.
  - `POST /api/projects/:projectId/status` body `{ action: ProjectAction }` → `ProjectDetail` (admin only).
  - `export const RESTORE_DAYS = 30` in `states.ts`.

- [ ] **Step 1: Write failing tests** in `project-states.test.ts`: `new project is draft`; `upload makes a draft ready`; `template project starts ready`; `duplicate of a project with a file is ready, without a file draft`; `admin activates, suspends, resumes, archives, reactivates`; `delete from active is refused`; `delete then restore returns the previous state`; `restore after 30 days is refused`; `member gets 403 on every action and on DELETE`; `archived project refuses edits, uploads and question edits`; `deleted project is 404 on GET and evaluations`; `list includes deleted projects with deletedAt and candidateCount`; `archived column stays in sync`; `migration classifies existing projects` (insert rows with the old columns before 0011 runs, as roles.test.ts does for 0009).
- [ ] **Step 2: Run** `pnpm --filter @skillcheck/api test project-states` — expect failures.
- [ ] **Step 3: Schema + migration.** Columns: `status text NOT NULL DEFAULT 'draft'` with CHECK of the six values, `status_changed_at timestamptz NOT NULL DEFAULT now()`, `suspended_at timestamptz`, `deleted_at timestamptz`, `status_before_delete text`. Generate with `pnpm --filter @skillcheck/api drizzle-kit generate --name project_status`, then append (as 0009 does): `ALTER TABLE "projects" NO FORCE ROW LEVEL SECURITY;` and `UPDATE projects SET status = CASE WHEN archived THEN 'archived' WHEN assessment IS NOT NULL THEN 'active' ELSE 'draft' END, status_changed_at = created_at;`
- [ ] **Step 4: `states.ts`** — `nextStatus(from: ProjectStatus, action: ProjectAction): ProjectStatus` throwing `HttpError(409, …)` with these messages:
  - activate not from ready: `Only a ready project can be activated.` (draft: `Upload an assessment first.`)
  - suspend not from active: `Only an active project can be suspended.`
  - resume not from suspended: `Only a suspended project can be resumed.`
  - archive not from active/suspended: `Only an active or suspended project can be archived.`
  - reactivate not from archived: `Only an archived project can be reactivated.`
  - delete from active: `Suspend or archive the project first.`; delete from deleted: `This project is already deleted.`
  - restore not from deleted: `Only a deleted project can be restored.`; restore after 30 days: `This project can no longer be restored.`
- [ ] **Step 5: Service.** `changeStatus(tx, userId, projectId, action, now)`: lock the row (`findRow(…, true)`, allowing deleted rows for restore), re-check the caller's role in the transaction (`roleOf`, 403 `NOT_ADMIN`), apply `nextStatus`, set `statusChangedAt=now`, `suspendedAt` (set on suspend, cleared otherwise), `deletedAt`/`statusBeforeDelete` (set on delete, cleared on restore), `archived` sync. Resume's link extension is Task 2's; leave a call site `onResume(tx, project, now)` that Task 2 fills (initially a no-op exported from `candidates/invitations.ts`). `findRow` treats deleted as 404 `Project not found.` except for `changeStatus`. `uploadAssessment`, `editQuestion`, `createProject` with a file, `duplicateProject` set `ready` when the project was `draft`. Edits/uploads on archived: 409 `This project is archived. Reactivate it to make changes.`
- [ ] **Step 6: Routes.** Add the status route with `requireAdmin`. Replace PATCH `archived` with nothing (drop it from the zod schema). `DELETE /api/projects/:projectId` → `changeStatus(…, "delete")` with `requireAdmin`, still 204. `listProjects` returns every project (deleted included) with `candidateCount` (count of invitations) and the new fields.
- [ ] **Step 7: Run** the new and updated tests, then `pnpm --filter @skillcheck/api test` and `pnpm typecheck` — all pass (web typecheck may fail on `archived`: fix the web types in `apps/web/src/api.ts` minimally so typecheck passes — `status` etc. — leaving UI work to Tasks 3–4).
- [ ] **Step 8: Commit** `feat(api): project states with admin-only transitions`.

### Task 2: States in the candidate flow, invitations, sweep and docs

**Files:**
- Modify: `apps/api/src/candidates/invitations.ts`, `apps/api/src/candidates/service.ts` (+ routes if bulk import invites), `apps/api/src/attempts/service.ts`, `apps/api/src/jobs/sweep.ts`, `apps/api/src/evaluations/service.ts` (deleted filter if not covered by Task 1), `apps/web/src/api.ts` (TakeState), `apps/web/src/pages/TakePage.tsx`, spec, README, `todo.md`
- Test: `apps/api/test/project-states-flow.test.ts`; update `invitations.test.ts`, `begin.test.ts`, `sweep.test.ts`, `apps/web/test/TakePage.test.tsx`

**Interfaces:**
- Consumes: Task 1's `status`, `suspendedAt`, `deletedAt`, `onResume` hook, `RESTORE_DAYS`.
- Produces: `TakeState` gains `"paused"`; `SweepReport` gains `projectsPurged: number`.

- [ ] **Step 1: Failing tests:** `invite, resend and retake need an active project` (messages below); `candidate link of a suspended project shows paused and begin is refused`; `attempt in progress continues and submits after suspend and archive`; `resume extends open links by the suspended time`; `resume leaves links that expired before the suspension alone`; `archived and deleted links are closed`; `candidate invitation views and the candidates list skip deleted projects`; `sweep purges projects deleted more than 30 days ago and keeps newer ones and the candidates`; web: `TakePage shows the paused message`.
- [ ] **Step 2: Invitations.** Replace `requireOpenProject` with a check on status, used by invite, resend, allowRetake and bulk import:
  - draft/ready: 409 `Activate the project to invite candidates.`
  - suspended: 409 `This project is suspended. Resume it to invite candidates.`
  - archived: 409 `This project is archived. Reactivate it to invite candidates.`
  - deleted: 404 `Project not found.`
  `onResume(tx, project, now)`: `UPDATE invitations SET expires_at = expires_at + (now − suspended_at) WHERE project_id = $1 AND expires_at > suspended_at`.
- [ ] **Step 3: Take flow.** In `resolve()`: keep in_progress and submitted first; then `suspended` → `paused`; then `archived`, `deleted`, `draft`, `ready` or no file → `closed`; then expiry, usage. `REFUSAL.paused = "This assessment is paused. Try again later."` Web TakePage message for paused: `${workspaceName} has paused this assessment for now. Your link stays valid, so try again later.`
- [ ] **Step 4: Hide deleted projects** from candidate invitation views (candidates list/detail), the evaluations endpoints, and anywhere else a project is joined for display (grep `projects` joins in apps/api/src).
- [ ] **Step 5: Sweep.** In the per-workspace transaction: delete projects with `status='deleted' AND deleted_at < now − 30 days`; count into `projectsPurged`.
- [ ] **Step 6: Docs.** Spec 5.3: replace "duplicate and archive" with the states and rules (short list); spec 7 data model: Project status fields; README Projects paragraph; `todo.md`: "After 2026-12-17: drop projects.archived (kept for the deploy window)".
- [ ] **Step 7: Run** `pnpm --filter @skillcheck/api test`, `pnpm --filter web test`, `pnpm typecheck` — pass.
- [ ] **Step 8: Commit** `feat: project states in invitations, candidate links and the sweep`.

### Task 3: Projects page — active cards and All projects list

**Files:**
- Modify: `apps/web/src/pages/projects/ProjectsPage.tsx`, `apps/web/src/api.ts` (project functions: `changeProjectStatus(id, action)`), `apps/web/src/theme/tokens.css`, `apps/web/src/ui/Icon.tsx` (add `rotate_ccw` → RotateCcw if missing), `apps/web/src/pages/candidates/CandidatesPage.tsx` (invitable = `status === "active"`), `CandidateDialog.tsx` comment
- Create: `apps/web/src/pages/projects/AllProjects.tsx`, `apps/web/src/pages/projects/states.ts` (labels, chip classes, icons, allowed actions per state and role — mirrors Global Constraints)
- Test: `apps/web/test/ProjectsPage.test.tsx` (rewrite archived parts), `apps/web/test/AllProjects.test.tsx`; e2e `apps/e2e/tests/project-states.spec.ts`

- [ ] **Step 1: Failing tests:** `only active projects are cards`; `no active projects shows the hint`; `All projects is collapsed and shows the total`; `filters by state with counts`; `search matches name and description`; `paginates 10 per page and changes page size`; `changing filter or search returns to page 1`; `admin sees the main action icon with its tooltip label`; `member sees no state actions`; `deleted row shows the erase date and Restore`; `activate calls the status endpoint and refreshes`.
- [ ] **Step 2: Implement** per `ProjectsByState.dc.html`:
  - Heading "Active · N" and hint "Open to candidates: you can invite people and they can take the test."; cards as today plus "N candidates"; empty: "No active projects. Activate a ready project from the list below." (or the existing "No projects yet" when there are none at all).
  - `<details>` "All projects · N", subtitle "Every project in any state: drafts, ready, paused, archived and recently deleted." Closed by default.
  - Search field (`aria-label="Search projects"`), filter chips "All N", "Draft N", … (aria-pressed), table columns Project, State, Assessment, Candidates, Last change, Actions; dates `d MMM yyyy`.
  - Row main action as icon button with CSS tooltip (reuse `.tb` with `aria-label` from the Platform page): Ready → Activate (play_arrow), Suspended → Resume (play_arrow), Archived → Reactivate (play_arrow), Deleted → Restore (rotate_ccw, hidden after 30 days). ⋮ `MenuButton` with the other allowed actions; Delete and Archive and Suspend ask with `ConfirmDialog`. Members: no action buttons, no menu.
  - Deleted row: name not a link; second line `Erased for good on <deletedAt + 30 days>`.
  - Pagination under the table: "Rows per page" select 10/25/50, "1–10 of N", previous/next and page number buttons; filter or search resets to page 1.
  - Success toast after each action: Activated → `Project activated`, suspend `Project suspended`, resume `Project resumed`, archive `Project archived`, reactivate `Project reactivated`, delete `Project deleted. You can restore it for 30 days.`, restore `Project restored`.
  - Confirm texts: Suspend `Suspend “<name>”? New candidates can't start until you resume it. People already in the test can finish.`; Archive `Archive “<name>”? Candidate links close and the results become read-only. You can reactivate it later.`; Delete `Delete “<name>”? You can restore it for 30 days. After that the project and its candidates' results are erased.`
- [ ] **Step 3: Run** web tests, typecheck, `pnpm --filter web build`, `pnpm e2e` — pass.
- [ ] **Step 4: Commit** `feat(web): projects page by state with the all-projects list`.

### Task 4: Project page header by state

**Files:**
- Modify: `apps/web/src/pages/projects/ProjectPage.tsx`, `ProjectDialog.tsx` (remove archive/delete/duplicate actions from the dialog), `apps/web/src/theme/tokens.css`
- Test: `apps/web/test/ProjectPage.test.tsx`; extend the Task 3 e2e spec

- [ ] **Step 1: Failing tests:** `shows the state chip next to the name`; `ready shows Activate and the ready banner`; `suspended shows Resume and the suspended banner`; `archived is read-only and shows Reactivate`; `active menu has Suspend, Archive, Duplicate and a disabled Delete with its hint`; `member sees Duplicate only`; `draft shows the upload banner`.
- [ ] **Step 2: Implement** per `ProjectStateHeaders.dc.html`: chip next to `<h1>`; buttons right: "Preview test" (when a file exists, as today "Preview as candidate" link), main button (admin): Ready → Activate, Suspended → Resume, Archived → Reactivate; "Edit project" stays for draft/ready/active/suspended; ⋮ menu with allowed actions + Duplicate (Duplicate for everyone). Banners (role="status"):
  - Draft: `Upload an assessment on the Assessment tab to get this project ready.`
  - Ready: `The assessment is uploaded and checked. Preview it, then activate the project to start inviting candidates.`
  - Suspended: `Suspended on <date>. Candidates who open their link see that the test is paused; anyone already in the test can finish. Link expiry is paused too: on Resume, links get back the days they lost.`
  - Archived: `Archived on <date>. Results stay readable; candidate links are closed. Reactivate the project to invite candidates again.`
  Archived hides Edit project, upload and question edit controls. The Active "Invite candidates" button from the artboard is left out (inviting stays on the Candidates page). Same confirms and toasts as Task 3 (share helpers from `states.ts`).
- [ ] **Step 3: Run** web tests, typecheck, build, e2e — pass.
- [ ] **Step 4: Commit** `feat(web): project page header by state`.

### Task 5: Evaluation charts

**Files:**
- Create: `apps/web/src/pages/evaluations/Charts.tsx`
- Modify: `apps/web/src/pages/evaluations/EvaluationPage.tsx`, `apps/web/src/theme/tokens.css`
- Test: `apps/web/test/EvaluationCharts.test.tsx`

- [ ] **Step 1: Failing tests:** `points bars use section points and max`; `minimum marker comes from hrOnly.minimumSectionPoints and a below-minimum icon shows`; `time bars use sectionTimes against the section limit scaled by timeFactor`; `timeline orders sections and marks leave/return pairs`; `an open leave at submit runs to the end`; `charts are hidden while the attempt is in progress (no grade)`.
- [ ] **Step 2: Implement** per `Evaluation.dc.html`:
  - `SectionPoints` and `SectionTime` side by side under the stats row (grid `repeat(auto-fit, minmax(440px, 1fr))`), each a `<figure>` with caption text from the artboard ("Points by section" / "Out of 12 per section…" → use "Points out of each section's maximum. The line marks a section's minimum."; "Time used of the limit" / "The full track is the section's time limit."). Bars `--prc`-tinted track and brand-colour fill (`var(--pr)`), 4px rounded data end, value text on the right; minimum marker line + "min N" label; red x icon with `aria-label="Below the minimum"`; "time out" chip as the Sections table does.
  - `AttemptTimeline` inside the Activity section: segments per section in order of `drawn.sections` with widths from `clock.sectionTimes`, axis 0 to the attempt's duration, ticks every 5 minutes; away periods from `events` leave→return (an unmatched leave runs to `submittedAt`) as orange marks (#e8710a) with a 2px surface ring and "away m:ss" labels; legend "Section in progress" / "Away from the page". Every mark has a `title`; each figure has an `aria-label` sentence.
  - Hidden when `grade` is null.
- [ ] **Step 3: Run** web tests, typecheck, build, e2e — pass.
- [ ] **Step 4: Commit** `feat(web): charts on the evaluation page`.
