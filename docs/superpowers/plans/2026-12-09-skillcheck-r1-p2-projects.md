# SkillCheck Release 1 · Plan 2: Projects and question files — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins can create, edit, duplicate, archive and delete projects, upload a question file that the server validates, edit a single question, download the file, and start a project from one of two template question sets.

**Architecture:** A new `projects` table (workspace-scoped, row-level security) holds each project and its current assessment as JSON. A `projects` module in `apps/api` (service + routes) uses `@skillcheck/engine` for validation, so the server is the authority; the web app runs the same validator first for instant feedback. The two templates are JSON files bundled into the API.

**Tech Stack:** As Plan 1: Node 22, TypeScript strict ESM, pnpm 9, Fastify 5 + zod 4, Drizzle + PostgreSQL 16 (Testcontainers in tests), React 18 + Vite + React Router 6 + TanStack Query, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md` (section 5.3; isolation from section 6).

## Where this plan sits

Release 1 is built in five plans (see Plan 1, `2026-12-09-skillcheck-r1-p1-foundation.md`). Plan 1 and the Google Cloud deploy are merged and live. This is Plan 2. Plans 3–5 are written after it.

Decisions in this plan that later plans build on:
- **Preview as candidate moves to Plan 4.** It reuses the candidate pages and the attempt flow that Plan 4 builds; building a second, throwaway candidate view here would be thrown away. Cost if wrong: admins can't preview until Plan 4.
- **Delete** exists as in the prototype. In this plan a project has no candidates or results yet. Plan 3 must decide what deleting a project with invitations does (the prototype deletes its results too).
- **Archive** only hides the project from the list here. Plan 3 adds "archived projects take no new invitations" and Plan 4 adds "candidates can't start an archived project" (prototype behaviour).

## Global Constraints

- Node 22 LTS, TypeScript `strict: true`, ES modules, pnpm 9 workspaces. No JavaScript files in `apps/` or `packages/` except generated output.
- **The repo is public.** No secrets, project IDs, emails or personal data in it.
- Commits: Conventional Commits (`feat(api): …`), author `sciobanu <5318270+sciobanu@users.noreply.github.com>`, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The question-file format and scoring rules are exactly those of the prototype and of `assessment-generator-prompt.md`. `packages/engine` (`validateAssessment`) is the single source of truth; the API never accepts a file it rejects.
- Every table holding company data has a `workspace_id` column protected by row-level security, **forced** (spec section 6).
- All times in API responses are epoch milliseconds from the server clock (`app.now()`).
- Interface language English; copy follows the prototype (quoted below where it is fixed).
- Project fields, trimmed: name 1–80 characters, description up to 300, welcome message up to 600.
- An uploaded file is at most **1 MB** (1 048 576 bytes of request body).

## Review Focus

1. **A project id from another workspace** in any project URL (read, edit, upload, edit question, duplicate, delete) should answer 404 "Project not found." and change nothing. *Test: Task 2 `another workspace's project is invisible and untouchable`.*
2. **A question edit that would break the file** (a RADIO question with two correct options, a correct answer that is not an option, different points inside a pooled section) should be refused with the engine's message, and the stored file must stay exactly as it was. *Test: Task 3 `an invalid question edit is refused and the stored file is unchanged`.*
3. **Changing a question's points in a file that states `totalPoints`** should keep the file valid by recomputing `totalPoints`, as the prototype does. *Test: Task 3 `editing points recomputes totalPoints`.*
4. **A file that is too large, not JSON, or not an object** should give a clear message (413 / 400 / 422), never a 500. *Tests: Task 3 `upload limits and malformed bodies give clear errors`, Task 6 `upload shows JSON and validation errors`.*
5. **Duplicating a project whose name is already 75–80 characters** should give a copy named within 80 characters that still ends in " (copy)" (the prototype could exceed its own limit). *Test: Task 2 `duplicate keeps the name within 80 characters`.*

---

### Task 1: The projects table with row-level security

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/db/rls.sql`
- Create: `apps/api/drizzle/0002_projects.sql` (+ snapshot and journal, generated)
- Test: `apps/api/test/isolation.test.ts`

**Interfaces:**
- Produces: Drizzle table `projects` with columns `id` (uuid, default `gen_random_uuid()`), `workspaceId` (`workspace_id`, not null, FK `workspaces.id`), `name` (text, not null), `description` (text, not null, default `''`), `welcome` (text, not null, default `''`), `archived` (boolean, not null, default false), `assessment` (jsonb, nullable), `fileName` (`file_name`, text, nullable), `uploadedAt` (`uploaded_at`, timestamptz, nullable), `createdAt` (as other tables). Index on `workspace_id`.

- [ ] **Step 1: Write the failing tests** in `isolation.test.ts`, following the file's existing setup (two workspaces A and B):
  - `projects: a workspace context sees and writes only its own projects`: insert a project in A's context and one in B's; A's context selects exactly its own; an UPDATE and a DELETE from A's context aimed at B's row affect 0 rows.
  - `projects: inserting a row for another workspace is refused`: in A's context, inserting with `workspaceId` = B rejects (RLS `WITH CHECK`); use `rejectionText` and expect `row-level security`.
  - `projects: a user-only context sees no projects`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- isolation`. Expected: FAIL (`projects` not defined).
- [ ] **Step 3:** Add the table to `schema.ts`, generate the migration with `pnpm --filter @skillcheck/api drizzle-kit generate --name projects`, and add to `rls.sql` (idempotent, same style): `ENABLE` + `FORCE ROW LEVEL SECURITY` on `projects`, and one policy `pr_all ON projects FOR ALL` with `USING` and `WITH CHECK` both `workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid`. The existing `GRANT … ON ALL TABLES` covers the new table because `rls.sql` runs after the migrations.
- [ ] **Step 4:** Run the isolation tests. Expected: PASS. Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): projects table with row-level security`.

### Task 2: Project CRUD, duplicate and archive

**Files:**
- Create: `packages/engine/src/summary.ts` (export from `index.ts`), `packages/engine/test/summary.test.ts`
- Create: `apps/api/src/projects/service.ts`, `apps/api/src/projects/routes.ts`
- Modify: `apps/api/src/app.ts` (register routes), `apps/api/src/http/errors.ts`
- Test: `apps/api/test/projects.test.ts`

**Interfaces:**
- Produces (engine): `assessmentSummary(f: AssessmentFile): AssessmentSummary` with `interface AssessmentSummary { title: string; sectionCount: number; questionCount: number; fileQuestionCount: number; points: number; totalTimeMinutes: number; pooled: boolean }`. `questionCount` counts what one candidate gets (`pickQuestions` when set, otherwise all questions of the section); `fileQuestionCount` counts every question; `points` is `candidateMaxPoints(f)`; `pooled` is true when any section's `pickQuestions` is below its question count.
- Produces (errors): `HttpError` gains an optional third argument `details?: Record<string, unknown>`; the error handler sends `{ error: message, ...details }`.
- Produces (API types, exported from `service.ts` and mirrored in `apps/web/src/api.ts` by Task 5):
  - `ProjectSummary = { id: string; name: string; description: string; archived: boolean; createdAt: number; assessment: AssessmentSummary | null }`
  - `ProjectDetail = { id: string; name: string; description: string; welcome: string; archived: boolean; createdAt: number; fileName: string | null; uploadedAt: number | null; assessment: AssessmentFile | null }`
- Produces (routes, all behind `requireMember`, all using `withWorkspace(db, req.workspaceId!, …)`):
  - `GET /api/projects` → `ProjectSummary[]`, newest first.
  - `POST /api/projects` body `{ name, description?, welcome? }` → 201 `ProjectDetail`.
  - `GET /api/projects/:projectId` → `ProjectDetail`.
  - `PATCH /api/projects/:projectId` body `{ name?, description?, welcome?, archived? }` → `ProjectDetail`.
  - `POST /api/projects/:projectId/duplicate` → 201 `ProjectDetail`.
  - `DELETE /api/projects/:projectId` → 204.
  - A project that doesn't exist or belongs to another workspace → 404 `{ error: "Project not found." }`.
- Exported for Task 3/4: `getProject(tx: Tx, id: string): Promise<ProjectDetail>` (throws the 404) and `toDetail(row): ProjectDetail`.

- [ ] **Step 1: Write the failing engine test** `summary.test.ts`: for `fixtures/valid/example.json` expect `{ sectionCount: 2, questionCount: 2, fileQuestionCount: 3, totalTimeMinutes: 8, pooled: true }` and `points` equal to `candidateMaxPoints`; for `support.json` expect `pooled: false` and `questionCount === fileQuestionCount`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/engine test -- summary`. Expected: FAIL. Implement `summary.ts`. Expected: PASS.
- [ ] **Step 3: Write the failing API tests** in `projects.test.ts` (use `testApp()`; sign up two companies through the API as `members.test.ts` does):
  - `creates, lists and reads a project`: POST trims the fields; the list has it with `assessment: null`; GET returns `fileName: null`, `uploadedAt: null`, `createdAt` equal to the test clock.
  - `validates project fields`: empty or blank name → 400; name of 81 characters → 400; description of 301 → 400; welcome of 601 → 400.
  - `edits and archives`: PATCH name and `archived: true`; the list still returns it with `archived: true` (the web app filters).
  - `duplicate copies the details and the file but not the archive flag`: archive a project with an assessment inserted directly in the DB, duplicate it; the copy is named `"<name> (copy)"`, `archived: false`, has an equal but separate assessment, the same `fileName` and `uploadedAt`, and a new `createdAt`.
  - `duplicate keeps the name within 80 characters`: an 80-character name gives a copy of exactly 80 characters ending in `" (copy)"`.
  - `deletes a project`: DELETE → 204, then GET → 404.
  - `another workspace's project is invisible and untouchable`: with company B's session, GET, PATCH, duplicate and DELETE on A's project all give 404 `"Project not found."`, and A's project is unchanged afterwards.
  - `signed-out requests get 401`.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test -- projects`. Expected: FAIL.
- [ ] **Step 5:** Implement the errors change, `service.ts` and `routes.ts` (zod schemas with `.trim()` then length limits; `:projectId` is `z.uuid()`, and a malformed id is a 404 too, not a 400). Register in `app.ts` next to `registerWorkspaceRoutes`.
- [ ] **Step 6:** Run the API tests and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 7: Commit** `feat(api): projects with duplicate, archive and delete`.

### Task 3: Uploading the question file and editing a question

**Files:**
- Modify: `apps/api/src/projects/service.ts`, `apps/api/src/projects/routes.ts`, `apps/api/src/http/errors.ts`
- Test: `apps/api/test/assessment.test.ts`

**Interfaces:**
- Consumes: `validateAssessment`, `candidateMaxPoints` (engine); `getProject`, `toDetail`, `HttpError` details (Task 2).
- Produces:
  - `PUT /api/projects/:projectId/assessment` body `{ fileName: string (1–200), assessment: unknown }`, route `bodyLimit` 1 048 576 → `ProjectDetail`, with `fileName` and `uploadedAt = now`. Invalid file → 422 `{ error: "This file can't be used.", errors: string[] }` (all the engine's messages; the web app shows the first 10).
  - `PUT /api/projects/:projectId/questions/:questionId` body `QuestionEdit = { title: string; code?: string; type: "RADIO" | "CHECKBOX"; options: string[]; correctAnswers: string[]; points: number; answerExplanation?: string }` → `ProjectDetail`. No file yet → 409 `"Upload the assessment first."`; unknown question id → 404 `"Question not found."`.
  - Body over the limit → 413 `{ error: "This file is too large. The limit is 1 MB." }` (map Fastify's `FST_ERR_CTP_BODY_TOO_LARGE` in the error handler).

The question edit replaces only the named fields of that question (id, `required` and its section stay); an empty or blank `code` or `answerExplanation` removes the key. If the file has `totalPoints`, set it to `candidateMaxPoints` of the edited file. Then validate the **whole** edited file; on failure answer 422 with the engine's messages and store nothing. On success store it and set `uploadedAt = now`; `fileName` stays.

- [ ] **Step 1: Write the failing tests** in `assessment.test.ts`:
  - `uploads a valid file`: `fixtures/valid/support.json` (read from `packages/engine/test/fixtures`) → 200, `assessment` deep-equals the file, `fileName` and `uploadedAt` set; the list's `assessment.title` is the file's title.
  - `rejects an invalid file with the engine's messages`: `fixtures/invalid/radio-two-answers.json` → 422, `error` "This file can't be used.", and `errors` equal to `validateAssessment(file).errors`; the project still has `assessment: null`.
  - `re-upload replaces the file`.
  - `upload limits and malformed bodies give clear errors`: a body just over 1 MB → 413 with the message above; `assessment: []` → 422 with `"The file must contain one JSON object."`; a request with invalid JSON text → 400 (not 500).
  - `edits a question`: change title, options, correct answer and explanation of a question in `support.json`; the response has the edit, other questions are unchanged, `uploadedAt` moved to the new clock, `fileName` unchanged.
  - `blank code and explanation remove the keys`.
  - `editing points recomputes totalPoints`: `support.json` states `totalPoints: 18`; raise one question's points by 2 and the stored `totalPoints` is 20 and the file validates.
  - `an invalid question edit is refused and the stored file is unchanged`: three cases, each → 422 with the engine's message and a stored file deep-equal to before: RADIO with two correct answers; a correct answer not among the options; a different `points` value inside a pooled section (use `example.json`, section A).
  - `question edits need a file and a known question`: 409 and 404 as above.
  - Cross-workspace: B's session uploading to or editing A's project → 404.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- assessment`. Expected: FAIL.
- [ ] **Step 3:** Implement both routes and the 413 mapping.
- [ ] **Step 4:** Run all API tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): upload, validate and edit the question file`.

### Task 4: Two template question sets

**Files:**
- Create: `apps/api/src/projects/templates/customer-support.json`, `apps/api/src/projects/templates/backend-developer.json`
- Create: `apps/api/src/projects/templates.ts`
- Modify: `apps/api/src/projects/routes.ts`, `packages/engine/test/conformance.test.ts`, `apps/api/tsconfig.json` (`resolveJsonModule` if not already on)
- Test: `apps/api/test/templates.test.ts`

**Interfaces:**
- Produces:
  - `TEMPLATES: readonly { id: "customer-support" | "backend-developer"; file: AssessmentFile }[]`, the JSON imported with `with { type: "json" }` so esbuild bundles it (no runtime file reads).
  - `GET /api/templates` (member) → `TemplateSummary[] = { id: string; description: string } & AssessmentSummary`, in the order above.
  - `POST /api/projects/from-template` body `{ templateId }` → 201 `ProjectDetail`: name = the template's `title` (cut to 80), empty description and welcome, a copy of the file, `fileName` `"<id>.json"`, `uploadedAt = now`. Unknown id → 404 `"Template not found."`.

**Template content.** Write both files by following `assessment-generator-prompt.md` (its format rules, quality rules and checklist; skip its interactive approval steps and use these blueprints as the approved blueprint). English, original wording, no real company, product or person names, no trick questions, every answer defensible. Each file has a `description` that tells an admin what it covers.

| | `customer-support` | `backend-developer` |
|---|---|---|
| Title | Customer Support Associate – Screening | Backend Developer – Screening |
| Sections | Written communication; Policy and judgement (pooled: 6 of 10); Prioritising the queue | Reading code (questions with `code`); HTTP, data and APIs (pooled: 6 of 10); Engineering judgement |
| Questions per candidate / in file | 18 / 22 | 18 / 22 |
| Total time | 20 min, each section time-limited | 25 min, each section time-limited |
| Types | RADIO and at least 3 CHECKBOX | RADIO and at least 3 CHECKBOX |
| Shuffle | `shuffleQuestions` and `shuffleOptions` true | same |
| `hrOnly` | `provisionalMinimumTotal` about 70 % of the points, one `minimumSectionPoints`, a `limitations` note | same, plus 1–2 `requiredCorrectQuestionIds` |

- [ ] **Step 1: Write the failing tests** in `templates.test.ts`:
  - `both templates are valid and match their blueprint`: `validateAssessment` ok; `assessmentSummary` gives `sectionCount: 3`, `questionCount: 18`, `fileQuestionCount: 22`, `pooled: true` and the total time above; no title or option mentions a real brand (assert none of a short list such as "Google", "Amazon", "Microsoft", "Zendesk", "Salesforce").
  - `lists the templates`: two entries with id, title, description and counts.
  - `creates a project from a template`: name, copied file, `fileName` `"customer-support.json"`; editing a question in it (Task 3 route) leaves `TEMPLATES` untouched (deep copy).
  - `unknown template id → 404`.
- [ ] **Step 2:** Extend `conformance.test.ts` so the Python checker and the engine also run on `apps/api/src/projects/templates/*.json` (expected: both say valid).
- [ ] **Step 3:** Run the API and engine tests. Expected: FAIL (no templates).
- [ ] **Step 4:** Write the two files and run the prompt's Python checker on each until it prints `COMPATIBLE`. Implement `templates.ts` and the two routes.
- [ ] **Step 5:** Run `pnpm test`, `pnpm typecheck`, and `pnpm --filter @skillcheck/api build`, then `grep -c "Customer Support Associate" apps/api/dist/server.js`. Expected: tests pass, and the count is at least 1 (the template is bundled).
- [ ] **Step 6: Commit** `feat(api): two template question sets`.

### Task 5: The projects page

**Files:**
- Modify: `apps/web/src/api.ts`, `apps/web/src/App.tsx`, `apps/web/src/shell/AppShell.tsx` (remove the `Projects` placeholder), `apps/web/src/theme/tokens.css`, `apps/web/test/setup.ts`
- Create: `apps/web/src/ui/Dialog.tsx`, `apps/web/src/pages/projects/ProjectsPage.tsx`, `apps/web/src/pages/projects/ProjectDialog.tsx`
- Test: `apps/web/test/ProjectsPage.test.tsx`

**Interfaces:**
- Consumes: the Task 2 and 4 routes and types.
- Produces: in `api.ts` the types `ProjectSummary`, `ProjectDetail`, `TemplateSummary`, `QuestionEdit`, `AssessmentSummary` (import `AssessmentFile` and `AssessmentSummary` from `@skillcheck/engine`) and the functions `getProjects`, `createProject`, `getProject`, `updateProject`, `duplicateProject`, `deleteProject`, `uploadAssessment`, `editQuestion`, `getTemplates`, `createFromTemplate`. `ApiError` keeps the response's `errors` array as `errors?: string[]`.
- Produces: `<Dialog open title onClose>` built on `<dialog>` with `showModal()` (polyfill `showModal`/`close` in `test/setup.ts`, since jsdom lacks them); `<ProjectDialog project? onClose onSaved>` used for create here and for edit in Task 6.
- Route: `/app` → `ProjectsPage`; `/app/projects/:projectId` → `ProjectPage` (Task 6; until then a placeholder is fine).

Page (copy from the prototype): heading "Projects", subtitle "Each project holds one assessment, its candidates and their evaluations.", button "New project". A grid of project cards (port `.pcard` and its parts from `index.html`): name, description if any, the assessment title or "No assessment uploaded yet", and when there is a file "N questions" and "N min". Archived projects are hidden unless the switch "Show archived (N)" (only shown when N > 0) is on; archived cards show the chip "Archived". Empty state: "No projects yet" / "Create a project, upload its assessment JSON, then assign candidates." Below the grid a section "Start from a template" lists each template (title, description, "N questions · N min") with a "Use template" button that creates the project and opens it.

The create dialog: title "New project", fields "Name" (placeholder "e.g. Backend developer, spring round", max 80), "Description (admins only)" (max 300), "Welcome message for candidates" (placeholder "Shown on the candidate's assessment card and before they start", max 600); buttons "Create" and "Cancel"; blank name → "Enter a project name." After creating, open the new project.

- [ ] **Step 1: Write the failing tests** (mock `fetch` as the existing web tests do):
  - `lists projects and hides archived ones until switched on`.
  - `shows the empty state and the templates`.
  - `creates a project and opens it`: fills the dialog, posts the trimmed values, navigates to `/app/projects/<id>`.
  - `asks for a name`: blank name shows "Enter a project name." and posts nothing.
  - `uses a template`: posts `{ templateId }` and opens the new project.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Port the prototype's CSS only for the pieces used (project cards, dialog, switch); keep the existing tokens.
- [ ] **Step 4:** Run the web tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): projects page with templates`.

### Task 6: The project page: details, file, questions

**Files:**
- Create: `apps/web/src/pages/projects/ProjectPage.tsx`, `AssessmentView.tsx`, `UploadZone.tsx`, `QuestionDialog.tsx`, `optionLines.ts`, `download.ts` (all in `apps/web/src/pages/projects/`)
- Modify: `apps/web/src/App.tsx`, `apps/web/src/theme/tokens.css`, `README.md`
- Test: `apps/web/test/optionLines.test.ts`, `apps/web/test/ProjectPage.test.tsx`

**Interfaces:**
- Consumes: Task 5's API functions, `Dialog`, `ProjectDialog`; engine `validateAssessment`, `assessmentSummary`.
- Produces: `parseOptionLines(text: string): { options: string[]; correctAnswers: string[] }` (trim lines, drop empty ones, a leading `*` marks a correct option and is removed, then trimmed) and `formatOptionLines(q: Question): string` (the reverse); `slug(s: string): string` (lowercase, accents stripped, runs of other characters to `-`, edge dashes trimmed) and `downloadAssessment(file: AssessmentFile): void` (file name `${slug(file.title) || "assessment"}.json`, content `JSON.stringify(file, null, 2)`).

Page, following the prototype's Assessment tab:
- Header: name, "Archived" chip, description, button "Edit project". The edit dialog (`ProjectDialog`, title "Edit project", button "Save") also has "Duplicate", "Archive"/"Restore" and "Delete". Delete asks (`window.confirm`, as the Members page does) `Delete “<name>”? The project and its assessment will be deleted.` Messages after each action: "Project saved", "Project duplicated" (open the copy), "Project archived", "Project restored", "Project deleted" (back to `/app`).
- No file: the upload zone only. With a file: title, description, "Download JSON"; chips "Questions shuffled", "Options shuffled", "Random question pools"; tiles "Time limit" (N min), "Questions per candidate" (plus "from N in the file" when pooled), "Points per candidate", "File" (file name and upload time); the section table (Section / Questions as "N of M" when pooled / Points / Time limit or "—"); "Thresholds (visible to admins only)" from `hrOnly`; a collapsible "Questions and answers" ("Edit any question here") listing each question with id, type ("Single choice" / "Select all"), points, title, code, options with correct ones marked, explanation, and an "Edit" button. Then the upload zone again, headed "Replace the assessment".
- Upload zone: "Upload the assessment", "Drop a .json file here or choose one: sections with questions, options, correct answers, points and time limits.", button "Choose file", drag and drop of one file. Before sending: a file over 1 MB → "This file is too large. The limit is 1 MB."; a parse error → "This file is not valid JSON. <message>"; engine errors → the alert "This file can't be used" with the first 10 messages and "…and N more." when there are more. The server's 422 `errors` are shown the same way. Success: "Uploaded “<title>”: N questions".
- Question dialog: title "Edit question <id>", notice "Section <id> · <title>. Candidates who already started keep the version they started with.", fields "Question", "Code (optional, shown in a monospace block with its indentation)", type "Single choice" / "Select all that apply", "Options, one per line. Start the correct ones with *", "Points" (whole number, 0 or more), "Explanation for reviewers"; button "Save question". No `*` line → "Mark at least one correct option with * at the start of its line." Before saving, validate the edited file with the engine and show its messages; show the server's 422 messages the same way. Success: "Question <id> saved".

- [ ] **Step 1: Write the failing unit tests** `optionLines.test.ts`: `"*Yes\n No \n\n* Maybe"` parses to options `["Yes","No","Maybe"]`, correct `["Yes","Maybe"]`; `formatOptionLines` then `parseOptionLines` round-trips a question; `slug("Évaluation – Backend Dev!")` is `"evaluation-backend-dev"`; `slug("!!!")` is `""`.
- [ ] **Step 2: Write the failing page tests** `ProjectPage.test.tsx`:
  - `shows the file summary`: for `example.json` the page shows "8 min", "2 from 3 in the file", the section table with "1 of 2", and the chip "Random question pools".
  - `upload shows JSON and validation errors`: a non-JSON file shows "This file is not valid JSON."; a file with 12 engine errors shows 10 messages and "…and 2 more."; nothing is posted in either case; a server 422 shows its `errors`.
  - `uploads a valid file`.
  - `edits a question`: changes the options text, sends the parsed `QuestionEdit`, shows "Question <id> saved".
  - `refuses a question without a correct option`: shows the `*` message and posts nothing.
  - `archives, duplicates and deletes`: each calls its route; delete asks first and returns to `/app`.
- [ ] **Step 3:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 4:** Implement. Register `/app/projects/:projectId`.
- [ ] **Step 5:** Update `README.md`: under the hosted version, say what works now (accounts, members, projects, question files, two templates) and that preview, candidates and the assessment flow come in the next plans.
- [ ] **Step 6:** Run `pnpm test`, `pnpm typecheck`, and `pnpm --filter @skillcheck/web build`. Expected: all pass. Then run the app locally (`docker compose up -d`, `pnpm --filter @skillcheck/api db:setup`, then `pnpm --filter @skillcheck/api dev` and `pnpm --filter @skillcheck/web dev`) and in a browser: create a project, upload `examples/backend-developer-screening.json`, edit a question, download the file, use a template, archive, duplicate, delete. Note in the report what you checked.
- [ ] **Step 7: Commit** `feat(web): project page with upload, question editing and download`.
