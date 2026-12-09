# Vettora Release 1 · Plan 4: Taking an assessment — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An invited candidate opens their link, reads the intro, accepts the privacy notice and begins; the server draws their questions, owns the clock, saves every answer as it is given, moves to the next section and submits when time runs out (even if the page is closed) and scores the attempt. Admins can preview an assessment, see each invitation's progress and score, and allow a retake.

**Architecture:** A new `attempts` table (forced row-level security) holds each attempt: a frozen copy of the drawn assessment, the clock, answers, flags, per-question time, activity events, consent and the score. All candidate calls go through the signed link from Plan 3 (`/api/take/:token/...`), so the server sets the workspace context from the token before any read. The server never sends correct answers, points, explanations or `hrOnly`. Time-based moves happen lazily: every read or write of an attempt first catches the stored clock up with `advanceByClock`, so a closed page gets exactly the same result as an open one. Admin preview runs in the browser with the engine and is never sent to the server.

**Tech Stack:** As Plans 1–3: Node 22, TypeScript strict ESM, pnpm 9, Fastify 5 + zod 4, Drizzle + PostgreSQL 16 (Testcontainers), React 18 + Vite + React Router 6 + TanStack Query, Vitest + Testing Library; `packages/engine` for draw, clock, grading and the public views.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md` (sections 5.2 counting, 5.3 preview, 5.4 resume and retakes, 5.5, 7 Attempt, 8 timing and cap tests). Follow-ups this plan closes: `2026-12-09-skillcheck-r1-p1-followups.md` ("Decide before writing Plan 4") and `2026-12-09-skillcheck-r1-p3-followups.md` ("Decide in Plan 4").

## Where this plan sits

Release 1 is built in five plans. Plans 1–2 are live; Plan 3 (candidates and invitations, branch `r1-p3-candidates`) is built and will be deployed together with this plan. This plan branches from `r1-p3-candidates`. Plan 5 adds reviewing (evaluations list, detail page, decisions, CSV, PDF), branding, data protection and launch.

Decisions in this plan (each one a ruling the reviewer may challenge):
- **Lazy clock, no background job.** Every read or write of an attempt (candidate calls, the admin candidates list) first runs `advanceByClock` with the server time and stores the result; a section that runs out is closed at its exact deadline, and a submission by time gets `submittedAt` = the deadline. Results are therefore identical whether the page was open or closed. A scheduled sweep is added only when something must happen without a read (the submission email, Release 2). Cost if wrong: an in-progress attempt nobody looks at stays "in progress" in the database until the next read.
- **Late answers are judged against recorded deadlines,** not against a clock that may already have moved: the engine records which sections ended by time, and a section's end is derived from `startedAt` and `sectionTimes` (Plan 1 follow-up). An answer for a section that the candidate left by pressing Next is never accepted.
- **Preview runs in the browser** with the full file (admins may see the answer key), using the engine's draw, clock and grading. It is never sent to the server, never stored and never counted.
- **Retakes:** `invitations.attempts_allowed` (default 1). "Allow retake" adds one, only when the latest attempt is submitted. Earlier attempts are kept. Each new start counts toward the monthly cap.
- **One start per press:** a partial unique index allows only one in-progress attempt per invitation, and the begin transaction locks the invitation row, so a double click or two tabs start one attempt and count once.
- **Deleting** a project or a candidate still deletes its invitations, and now their attempts too (as the prototype deletes results); the confirm texts say so.
- **The cap email becomes reliable per member:** each member's email is sent and logged separately, so one failure doesn't stop the others (Plan 3 follow-up).

## Global Constraints

- Node 22 LTS, TypeScript `strict: true`, ES modules, pnpm 9 workspaces. No JavaScript files in `apps/` or `packages/` except generated output.
- **The repo is public.** No secrets, project IDs, emails or personal data. Test data uses `example.test` addresses.
- Commits: Conventional Commits, author `sciobanu <5318270+sciobanu@users.noreply.github.com>`, with the attribution trailers the session gives.
- Every table holding company data has a `workspace_id` column protected by forced row-level security.
- All times in API responses are epoch milliseconds from the server clock (`app.now()`); responses that drive a countdown also return `serverNow`.
- User-facing name **Vettora**; interface language English; candidate copy as quoted in this plan (taken from the prototype).
- The candidate's browser never receives `correctAnswers`, `points`, `answerExplanation`, `hrOnly`, `totalPoints` or another candidate's data. Only `publicIntro` / `publicSection` shapes leave the server.
- Grace for late answers: **5 s** online, **60 s** when the page reports it was offline (`ONLINE_GRACE_MS`, `OFFLINE_GRACE_MS`).
- Time factor: extra time 0 / 25 / 50 / 100 % → factor 1 / 1.25 / 1.5 / 2.
- Warnings at **5 minutes** and **1 minute** left in total, and **1 minute** left in a timed section.
- Activity events: `leave`, `return`, `copy`, `paste`; at most **400** per attempt.
- Candidate fields: each value at most 200 characters; required fields non-empty.
- Keys **1–9** choose the matching option of the focused question.

## Review Focus

1. **An answer that arrives just after a section's time ran out** (within 5 s online, 60 s after an offline period) should count, even when the server already moved the attempt on; later than that it is refused and the candidate is told which answers didn't count. *Tests: Task 1 `accepts a late answer within grace after the clock advanced`, Task 4 `a late answer within grace counts after the section closed by time`.*
2. **Pressing Begin twice** (double click, two tabs) should start one attempt and count one candidate. *Test: Task 3 `parallel begins start one attempt and count once`.*
3. **A candidate who closes the page and comes back after the total time** should see the thank-you screen, with the attempt submitted at the deadline, marked as submitted by time, and scored. *Test: Task 4 `a closed page is submitted at the deadline on the next read`.*
4. **The cap reached at the moment a candidate presses Begin** should refuse that start with the "not available right now" page, never interrupt anyone already started, and email the admins once. *Test: Task 3 `begin at the cap is refused and admins are emailed once`.*
5. **An answer for a question outside the current section, an option that isn't in the question, or two options for a single-choice question** should be refused and change nothing. *Test: Task 4 `malformed answers are refused and nothing is stored`.*

---

### Task 1: Engine: stored-clock grace, guards and pinned draws

**Files:**
- Modify: `packages/engine/src/clock.ts`, `packages/engine/src/index.ts` (export new names)
- Create: `packages/engine/src/extra.ts`
- Test: `packages/engine/test/clock.test.ts`, `packages/engine/test/rng.test.ts`, `packages/engine/test/extra.test.ts`

**Interfaces:**
- `AttemptClock` gains `timedOut: string[]` (ids of sections that ended by time, including the last one on a submission by time); `startClock` sets `[]`. Existing callers keep working.
- `submit` and `nextSection` on a clock whose `status` is `submitted` return it unchanged (Plan 1 follow-up "guard submitted clocks").
- `sectionWindow(f: AssessmentFile, c: AttemptClock, index: number): { start: number; end: number | null }`: section `index`'s start is `startedAt` plus the `sectionTimes` of the sections before it; `end` is start + its `sectionTimes` entry when it has ended, else `null`.
- `acceptsStoredAnswer(f, c: AttemptClock, sectionIndex: number, arrivedAt: number, afterOffline: boolean): boolean`: the current in-progress section accepts while `arrivedAt <= deadlines(f, c).section + grace`; an ended section accepts only if its id is in `timedOut` and `arrivedAt <= end + grace`; anything else is refused.
- `extra.ts`: `timeFactorOf(extraTime: 0 | 25 | 50 | 100): 1 | 1.25 | 1.5 | 2` (throws `RangeError` for anything else — Plan 1 follow-up "validate timeFactor").

- [ ] **Step 1: Write the failing tests.** `clock.test.ts`: `records sections that ended by time`; `submit and nextSection leave a submitted clock unchanged`; `sectionWindow derives starts and ends from sectionTimes`; `accepts a late answer within grace after the clock advanced` (advance past a section deadline, then an answer for that section at deadline + 4 s online → true, + 6 s → false, + 59 s offline → true); `never accepts an answer for a section left by Next`; plus the Plan 1 follow-up cases: `a section without a time limit`, `an answer at exactly the total deadline`, `replaying across several sections`, `advancing exactly at a deadline`. `rng.test.ts`: `seededRng output is pinned` (the first five values for seed `"vettora"` as literal numbers, captured once from the current implementation). `extra.test.ts`: the four mappings and a `RangeError` for 30.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/engine test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces; `advance` and `submit` add the section id to `timedOut` when `auto` is true.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/engine test` and `pnpm typecheck`. Expected: all pass (the API and web still compile).
- [ ] **Step 5: Commit** `feat(engine): stored-clock grace, submitted-clock guards and pinned draws`.

### Task 2: The attempts table

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/db/rls.sql`
- Create: `apps/api/drizzle/0004_attempts.sql` (+ snapshot and journal, generated)
- Test: `apps/api/test/isolation.test.ts`

**Interfaces:**
- `invitations.attemptsAllowed` (`attempts_allowed`, integer, not null, default 1).
- `attempts`: `id` uuid default `gen_random_uuid()`, `workspaceId` (FK, not null), `invitationId` (FK invitations, `onDelete: "cascade"`, not null), `seed` text not null, `drawn` jsonb not null (the drawn `AssessmentFile`), `clock` jsonb not null (`AttemptClock`), `answers` jsonb not null default `{}` (`Record<string, string[]>`), `flags` jsonb not null default `{}` (`Record<string, true>`), `qtimes` jsonb not null default `{}` (`Record<string, number>` ms), `events` jsonb not null default `[]` (`{ t: number; k: "leave" | "return" | "copy" | "paste"; s: number }[]`), `fields` jsonb not null default `[]` (`{ title: string; value: string }[]`), `consentAt` (`consent_at`, timestamptz, not null), `status` text not null (`in_progress` | `submitted`, kept equal to `clock.status`), `score` jsonb (nullable; `{ total: number; max: number; result: "ok" | "warn" | "fail" | null }`), `createdAt`. Index on `workspace_id`; index on `invitation_id`; partial unique index `attempts_one_active` on (`invitation_id`) where `status = 'in_progress'`.

- [ ] **Step 1: Write the failing tests** in `isolation.test.ts`, as for the Plan 3 tables: `attempts: a workspace context sees and writes only its own rows`, `attempts: inserting a row for another workspace is refused`, `attempts: a user-only context sees no rows`, `attempts: the platform setting does not open attempts`, `attempts: only one in-progress attempt per invitation`, `attempts: deleting an invitation deletes its attempts`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- isolation`. Expected: FAIL.
- [ ] **Step 3:** Add the column and table, generate with `pnpm --filter @skillcheck/api drizzle-kit generate --name attempts`, and add `ENABLE` + `FORCE ROW LEVEL SECURITY` and policy `at_all` to `rls.sql` in the existing style.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): attempts table with row-level security`.

### Task 3: The intro and Begin

**Files:**
- Create: `apps/api/src/attempts/service.ts`, `apps/api/src/attempts/routes.ts`
- Modify: `apps/api/src/candidates/invitations.ts` (`linkPage` → richer view), `apps/api/src/usage/service.ts` (cap email per member), `apps/api/src/app.ts`
- Test: `apps/api/test/begin.test.ts`, `apps/api/test/invitations.test.ts`, `apps/api/test/usage.test.ts`

**Interfaces:**
- `DEFAULT_PRIVACY_NOTICE` (exact text): "Your answers, the time you spend and whether you leave this page during the assessment are recorded. They are shared only with the hiring team for this role, used only to evaluate your application, and deleted when the hiring process ends. You can ask the hiring team for a copy or for deletion at any time."
- `GET /api/take/:token` returns `TakeView = { workspaceName; projectName; candidateName; state: "available" | "in_progress" | "submitted" | "expired" | "closed" | "unavailable"; welcome: string; privacyNotice: string; timeFactor: 1 | 1.25 | 1.5 | 2; intro: PublicIntro | null; submittedAt: number | null; autoSubmitted: boolean }`. State order: an in-progress attempt → `in_progress` (even if the link expired or the project was archived: a started candidate is never interrupted); else when the latest attempt is submitted and no retake is left → `submitted`; else `closed` (archived or no file), `expired`, `unavailable` (cap), `available`. `intro` is `publicIntro(project file)` when the state is `available`, else null. `privacyNotice` is the workspace's notice, or the default when empty.
- `POST /api/take/:token/begin` body `{ fields: string[]; consent: true }` (fields in the order of `candidateFields`) → 201 `{ attemptId: string }`. In one transaction that locks the invitation row: recheck the state is `available` (else 409 with the state's sentence from Task 6, e.g. "This assessment isn't available right now. The hiring team has been told."); validate fields (400 "Fill in {title}." for a missing required one); `countStart` — when not counted, roll back and answer 409 with the unavailable sentence, and after the transaction call `notifyCapReached`; otherwise insert the attempt with a fresh random `seed`, `drawn = drawAssessment(file, seededRng(seed))`, `clock = startClock(now, timeFactorOf(candidate.extraTime))`, `fields` with titles, `consentAt = now`, `status = "in_progress"`. When `countStart` returns `justReached`, call `notifyCapReached` after commit.
- `notifyCapReached` sends each member's email separately; a failed send is logged (code only, no address) and the others still go out.

- [ ] **Step 1: Write the failing tests.** `begin.test.ts`: `the take view shows the intro without answer keys` (no `correctAnswers`, `points`, `answerExplanation`, `hrOnly` anywhere in the JSON; `timeFactor` 1.5 for +50 %); `begin starts an attempt and counts one candidate`; `begin needs consent and required fields` (400s, nothing counted); `parallel begins start one attempt and count once` (5 parallel requests → one 201, `usage.started` 1); `begin at the cap is refused and admins are emailed once` (cap 1: first begin ok, another candidate's begin → 409 unavailable; one email per member, sent once); `an expired, archived or file-less invitation can't begin` (409s); `a started attempt stays in progress after the link expires or the project is archived` (state `in_progress`); `the drawn copy doesn't change when the question file is edited later`. `usage.test.ts`: `one failed cap email doesn't stop the others`.
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): candidate intro and begin, counted against the cap`.

### Task 4: The attempt flow on the server

**Files:**
- Modify: `apps/api/src/attempts/service.ts`, `apps/api/src/attempts/routes.ts`
- Test: `apps/api/test/attempt-flow.test.ts`

**Interfaces:**
- Every call below loads the token's attempt with `SELECT … FOR UPDATE` (the in-progress one, else the latest), runs `advanceByClock(drawn, clock, now)`, and when that submits, sets `status`, stores `score` from `gradeAttempt(drawn, answers)` (`total`, `max`, `result`) and saves before doing anything else. No attempt → 404 "This assessment hasn't started."
- `GET /api/take/:token/attempt` → `AttemptView = { status: "in_progress" | "submitted"; serverNow: number; sectionIndex: number; section: PublicSection | null; deadlines: { section: number; total: number } | null; answers: Record<string, string[]>; flags: string[]; submittedAt: number | null; autoSubmitted: boolean }` (`section`, `deadlines`, `answers`, `flags` only for the current section while in progress).
- `PUT /api/take/:token/answers` body `{ sectionIndex: number; offline: boolean; answers: Record<string, string[]>; times?: Record<string, number> }` → `{ accepted: string[]; rejected: string[]; view: AttemptView }`. A question id must belong to section `sectionIndex` of the drawn file, every option must be one of its options, no duplicates, at most one for `RADIO`; otherwise 400 "These answers don't match the questions." and nothing is stored. Each answer is then accepted when `acceptsStoredAnswer(drawn, clock, sectionIndex, now, offline)` (an empty array clears the answer); rejected ones are listed. `times` adds to `qtimes` (each value 0–3 600 000 ms, else ignored).
- `PUT /api/take/:token/flags` `{ questionId: string; flagged: boolean }` → `AttemptView` (current section's questions only; 400 otherwise).
- `POST /api/take/:token/events` `{ events: { t: number; k: "leave" | "return" | "copy" | "paste" }[] }` (1–50 per call) → 204. `t` is clamped to [`startedAt`, now]; `s` is the current section index; events beyond 400 per attempt are dropped.
- `POST /api/take/:token/next` `{ sectionIndex: number }` and `POST /api/take/:token/submit` `{ sectionIndex: number }` → `AttemptView`. They act only when `sectionIndex` is the current section of an in-progress attempt (otherwise they return the view unchanged, so a repeated click is harmless); `submit` only on the last section (400 "This isn't the last section." otherwise) and scores the attempt.

- [ ] **Step 1: Write the failing tests** in `attempt-flow.test.ts` (use the test clock): `the attempt view never contains answer keys`; `answers are saved as they are given and returned on reload`; `malformed answers are refused and nothing is stored` (question from another section, unknown option, two options on RADIO); `a late answer within grace counts after the section closed by time` (and one at +6 s online is rejected and listed); `an answer for a section left with Next is rejected`; `a closed page is submitted at the deadline on the next read` (`submittedAt` = total deadline, `autoSubmitted` true, `score` stored); `a timed section moves on by itself`; `next and submit are idempotent for a stale section index`; `submit scores the attempt with the engine` (score equals `gradeAttempt` on the stored drawn file and answers); `flags and per-question time are stored`; `activity events are clamped and capped at 400`; `a started attempt keeps working after the cap is reached` (cap 1, candidate A begins, candidate B is refused, A still saves answers and submits); `another link can't reach this attempt` (a token for another invitation of the same workspace sees its own state only).
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/api test -- attempt-flow`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): server-owned attempt flow with autosave and lazy time-outs`.

### Task 5: Progress, scores and retakes for admins

**Files:**
- Modify: `apps/api/src/candidates/service.ts`, `apps/api/src/candidates/invitations.ts`, `apps/api/src/candidates/routes.ts`
- Test: `apps/api/test/retake.test.ts`, `apps/api/test/candidates.test.ts`

**Interfaces:**
- `InvitationView` gains states `"in_progress"` and `"submitted"` (they take precedence over `expired`/`not_sent`), and `attempts: number`, `retakesLeft: number` (`attempts_allowed - attempts`, not below 0), `score: { total: number; max: number; result: "ok" | "warn" | "fail" | null } | null` (the latest submitted attempt), `submittedAt: number | null`.
- `listCandidates` first catches up every in-progress attempt of the workspace (same rule as Task 4), so the list never shows an attempt as in progress after its time ran out.
- `POST /api/invitations/:invitationId/retake` → `InvitationView`: only when the latest attempt is submitted and no retake is waiting (409 "A retake is already allowed." / 409 "There is nothing to retake yet."); adds 1 to `attempts_allowed`. The link works again (state `available`) and restarts its expiry (`now + linkDays`). Resend and Copy link work as before.

- [ ] **Step 1: Write the failing tests.** `retake.test.ts`: `allow retake opens the link again and keeps the earlier attempt`; `a retake counts as a new candidate`; `retake is refused while in progress or already allowed`; `another workspace's invitation can't be given a retake` (404). `candidates.test.ts`: `the list shows progress, score and attempts`; `the list submits attempts whose time ran out`.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/api test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): invitation progress, scores and retakes`.

### Task 6: Candidate intro, Begin and the thank-you screen

**Files:**
- Modify: `apps/web/src/pages/TakePage.tsx`, `apps/web/src/api.ts`, `apps/web/src/App.tsx` (route `/a/:token/test` for Task 7)
- Create: `apps/web/src/pages/take/Intro.tsx`, `apps/web/src/pages/take/ThankYou.tsx`
- Test: `apps/web/test/TakePage.test.tsx`

**Interfaces:**
- `api.ts`: `TakeView` and `AttemptView` mirrored; `beginAttempt(token, body)`, `getAttempt(token)`, `saveAnswers(token, body)`, `setFlag(token, body)`, `sendEvents(token, events)`, `nextSection(token, sectionIndex)`, `submitAttempt(token, sectionIndex)`.
- Copy by state: `expired`, `closed`, `unavailable` as in Plan 3; `in_progress` → go straight to `/a/:token/test`; `submitted` → ThankYou.
- **Intro** (`available`), following the prototype: heading = `intro.title`, the description, facts "{minutes} minutes", "{n} questions", "{n} sections" (minutes = `totalTimeMinutes × timeFactor`, shown as the prototype's `dur`); the welcome message in a card; "Before you start" with these items, in order:
  - "You have {minutes} minutes in total{, including {p}% extra time}. The timer starts when you press Begin and keeps running if you close this page."
  - (only when a section has its own limit) "Each section has its own time. When it runs out, the next section starts on its own. You'll get a warning shortly before."
  - "You can't go back to a section after you leave it. Within a section, use the numbers at the top to jump between questions and the flag to mark one to come back to."
  - "Stay on this page while you work: leaving it, copying and pasting are recorded and shared with the hiring team."
  - "Tip: after clicking a question, press 1–9 to choose an option. The text-size button makes the text larger."
  - "When the total time runs out, your answers are submitted automatically."
  - "If your connection drops, keep going: your answers are kept on this device and sent when you're back online. Answers that reach us more than a minute after a time limit can't count."
  then the sections table (Section, Questions, Time); the practice question "Practice: which of these is a day of the week?" with options January, Monday, Winter, Midnight (correct Monday; feedback "Correct." / "Not quite: the answer is Monday."), hint "Not timed and not scored: just try how answering works."; "Your details" with one input per candidate field (a field whose title contains "name" is prefilled with the candidate's name); "Read the privacy notice" (expandable, the `privacyNotice`); the checkbox "I have read the privacy notice and I agree to take this assessment under these conditions."; button "Begin assessment". Errors: "Tick the box to agree before you begin." and the API's messages.
- **ThankYou:** "Thank you, {first name}!" and "Your answers were submitted{ when the time ran out}. The hiring team will review them and contact you."

- [ ] **Step 1: Write the failing tests** in `TakePage.test.tsx` (keep the Plan 3 cases): `shows the intro with extra time and the rules`; `the practice question gives feedback`; `begin needs the consent box`; `begin sends the fields and opens the test`; `in progress goes to the test`; `submitted shows the thank-you screen` (with "when the time ran out" when `autoSubmitted`); `inputs and the consent box have labels`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces, reusing the prototype's look through the existing CSS tokens.
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/web test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): candidate intro, begin and thank-you`.

### Task 7: The test page

**Files:**
- Create: `apps/web/src/pages/take/TestPage.tsx`, `apps/web/src/pages/take/useAttempt.ts` (server state, save queue, offline handling, clock offset), `apps/web/src/pages/take/activity.ts`
- Test: `apps/web/test/TestPage.test.tsx`, `apps/web/test/useAttempt.test.ts`

**Interfaces and behaviour (copy from the prototype):**
- Header: "Section {i} of {n}", the section title, the text-size toggle (`aria-pressed`, label "Larger text"), timers "Section" (only when the section has a limit) and "Time left" (`role="timer"`), computed from `deadlines` and the offset `serverNow − Date.now()` measured at each response; the question navigator (buttons "Question {n}", marked answered / flagged); a progress bar.
- Each question: number, title, `code` in a code block, "Select all that apply." for checkboxes, options as radio or checkbox inputs with keys 1–9 shown, a flag button "Flag question {n}" (`aria-pressed`).
- Footer: "{a} of {n} answered{ · {f} flagged}" and the button "Next section" or "Submit assessment". Confirm dialog: title "Go to the next section?" / "Submit your answers?", text built from "{n} questions in this section are not answered." (singular "1 question … is not answered."), "{n} questions are flagged to come back to.", and "You can't come back to this section." / "You can't change your answers after you submit."; buttons "Cancel" and "Next section" / "Submit".
- Saving: every change is sent at once (`saveAnswers` for the current section with `times` since the last save). While a save fails or the browser is offline, changes are queued in `localStorage` under `vettora-answers:{token}`, the bar "You're offline. Your latest answers are not saved yet." shows, and the queue is sent with `offline: true` when the connection is back (on `online` and every 5 s). Rejected answers show "{n} answers arrived after the time limit and did not count: questions {list}." (singular "1 answer arrived … question {n}."), naming the question numbers as the candidate saw them. Answers are restored from the server view on reload, merged with the local queue.
- Time: warnings as toasts "5 minutes left in total.", "1 minute left in total. Unanswered questions score 0.", "1 minute left in this section."; when a deadline passes, the page reloads the attempt (`getAttempt`), and shows "Time for that section ended. The next section has started." or goes to the thank-you screen with "Time is up. Your answers were submitted.".
- Activity: `visibilitychange`/`blur` → `leave`, `focus` → `return` (no repeats), `copy`, `paste`; batched to `sendEvents` every few seconds and on page hide.

- [ ] **Step 1: Write the failing tests.** `useAttempt.test.ts`: `queues answers while offline and sends them with offline true`; `merges the local queue over the server view on reload`; `computes time left with the server offset`. `TestPage.test.tsx`: `shows the section, timers and navigator`; `choosing an option saves it`; `keys 1–9 choose an option of the focused question`; `flagging marks the navigator`; `next asks with the unanswered and flagged counts`; `submit goes to the thank-you screen`; `shows the offline bar and the late-answer notice`; `warns at 5 and 1 minutes`; `timers, questions and flags have accessible names`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces (fake timers in tests).
- [ ] **Step 4:** Run `pnpm --filter @skillcheck/web test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): the candidate test page with autosave and offline handling`.

### Task 8: Preview, progress and retakes in the admin pages

**Files:**
- Create: `apps/web/src/pages/projects/PreviewPage.tsx` (route `/app/projects/:projectId/preview`)
- Modify: `apps/web/src/pages/projects/ProjectPage.tsx` ("Preview as candidate" button, enabled when a file exists), `apps/web/src/pages/take/*` (accept a local driver so the same Intro and Test components run on an in-memory attempt), `apps/web/src/pages/candidates/InvitationChip.tsx`, `CandidatesPage.tsx`, `apps/web/src/pages/projects/ProjectsPage.tsx` / `ProjectDialog.tsx` (delete confirm text), `apps/web/src/api.ts`, `README.md`
- Test: `apps/web/test/PreviewPage.test.tsx`, `apps/web/test/CandidatesPage.test.tsx`, `apps/web/test/ProjectPage.test.tsx`

**Interfaces and behaviour:**
- **Preview:** the bar "Preview. You see what candidates see. Nothing is saved." with "Exit preview"; the same Intro (no consent needed: Begin works without it, timeFactor 1) and Test pages driven by the engine in memory (`drawAssessment` with a random seed, `startClock`, `advanceByClock`, `nextSection`, `submit`, `gradeAttempt`); a "Skip to next section" / "Finish now" button; at the end "Preview result" with score "{total} / {max}", time used and the result, plus "Preview again" and "Back to project". No request is sent to `/api/take`.
- **Candidates page chips:** "In progress" for `in_progress`; "Submitted · {total}/{max}" for `submitted` (plus "· {attempts} attempts" when more than one); menu item "Allow retake" on submitted invitations without a retake waiting, with the confirm "Allow {name} to take {project} again? The earlier attempt is kept and the new one counts as a candidate this month." and the status "{name} can take {project} again.".
- **Delete confirms:** candidate "Delete {name}? Their invitations and results are deleted, and their links stop working."; project: add "Its invitations and results are deleted too." to the existing confirm.
- README: the hosted-version summary says candidates can take assessments; the plans list gets Plan 4 as built.

- [ ] **Step 1: Write the failing tests.** `PreviewPage.test.tsx`: `preview runs without the server and shows the result` (no fetch to `/api/take`); `skip moves to the next section`. `CandidatesPage.test.tsx`: `shows in progress and submitted with the score`; `allow retake asks, calls the API and shows the status`; the new delete text. `ProjectPage.test.tsx`: `preview is offered when a file exists`.
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL.
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run `pnpm test`, `pnpm typecheck` and `pnpm build`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(web): preview as candidate, progress and retakes`.
