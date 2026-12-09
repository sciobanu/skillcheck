# SkillCheck Release 1 · Plan 1: Foundation, assessment engine and accounts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A TypeScript monorepo with a tested, shared assessment engine (validation, drawing, clock, scoring, candidate view), a PostgreSQL schema with workspace isolation, and working company sign-up, sign-in, email verification, password reset and member invitations, through an API and a minimal web app.

**Architecture:** pnpm workspace with three packages: `packages/engine` (pure TypeScript, no I/O, used by server and browser), `apps/api` (Fastify server, Drizzle ORM, PostgreSQL with row-level security), `apps/web` (React with Vite). The prototype files (`index.html`, `fonts/`, `examples/`, the prompt) stay where they are at the repo root.

**Tech Stack:** Node 22, TypeScript 5 (strict, ESM), pnpm 9, Vitest, Fastify 5 + zod, Drizzle ORM + drizzle-kit, PostgreSQL 16, Testcontainers, `@node-rs/argon2`, nodemailer (Mailpit locally), React 18 + Vite + React Router 6 + TanStack Query.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md`

## Where this plan sits

Release 1 (spec section 5.11) is built in five plans, each ending in working, tested software:

1. **This plan:** foundation, assessment engine, accounts and workspaces (spec 5.1 without two-step sign-in; the engine for 5.3-5.5).
2. Projects and question files: projects, upload with validation, editing a question, two templates, preview (5.3).
3. Candidates and invitations: candidates, CSV import, email links, extra time, retakes, the free monthly cap (5.2, 5.4).
4. Taking an assessment: the server-owned flow, autosave, offline handling, the clock job, the activity log, consent (5.5).
5. Reviewing, branding, data protection and launch: evaluations, decisions, CSV, in-browser PDF, branding, retention and deletion, funnel numbers, monitoring, backups, landing page, end-to-end tests, deployment (5.6-5.10).

Plans 2-5 are written when the plan before them is done, so they can use the names this one fixes.

## Global Constraints

- Node 22 LTS, TypeScript `strict: true`, ES modules everywhere, pnpm 9 workspaces. No JavaScript files in `apps/` or `packages/` except generated output.
- **The repo is public.** No secrets in it: real values go in `.env` (git-ignored). Only `.env.example` with placeholder values is committed.
- Commits: Conventional Commits (`feat(engine): …`), author `sciobanu <5318270+sciobanu@users.noreply.github.com>`, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The question-file format and scoring rules are exactly those of the prototype and of `assessment-generator-prompt.md` (spec 5.3). `packages/engine` is their single source of truth (spec section 6).
- Candidates never receive `correctAnswers`, `answerExplanation`, `points` or `hrOnly` (spec 5.5).
- Answer grace after a deadline: **5 seconds** online, **60 seconds** after the page reports it was offline (spec 5.5).
- All times are epoch milliseconds from the server clock. The browser clock is never trusted.
- Every table holding company data has a `workspace_id` column protected by row-level security (spec section 6).
- Interface language: English. Copy follows the prototype's tone (plain, short sentences).
- *My call (not in the spec):* admin passwords need at least 10 characters, hashed with argon2id. Session cookie `sc_session`: httpOnly, SameSite=Lax, Secure in production, 30 days. Email links: verification 48 h, password reset 1 h, member invitation 7 days, all single-use and stored as SHA-256 hashes.

## Review Focus

1. **The same person signing up twice with different capitalisation** (`Ana@Example.com`, then `ana@example.com`) should hit "An account with this email already exists", not create a second account. *Test: Task 9 `signup rejects an existing email in any case`.*
2. **Old or reused email links** (verification, reset, invitation) should fail with a clear message and work only once. *Tests: Task 9 `reset token works once and expires after 1 hour`, Task 10 `invite token is single-use`.*
3. **A candidate's page closed across several deadlines** should still book each section's real time, not charge all of it to the first section (the prototype had this bug). *Test: Task 4 `replays section deadlines before the total deadline`.*
4. **An admin of one workspace guessing another workspace's id**, by switching to it or by listing its members, should get 403 and no data. *Tests: Task 7 `RLS hides other workspaces' rows`, Task 10 `cannot switch to or read a workspace you are not a member of`.*
5. **A question file whose correct answer differs from its option only by a trailing space or capital letter** should be rejected naming the question, because it would score everyone as wrong. *Test: Task 2 `correct answer must match an option exactly`.*

---

### Task 1: Monorepo scaffold and CI

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.nvmrc` (`22`), `.env.example`, `.github/workflows/ci.yml`
- Create: `packages/engine/package.json` (name `@skillcheck/engine`), `packages/engine/tsconfig.json`, `packages/engine/src/index.ts`, `packages/engine/test/smoke.test.ts`

**Interfaces:**
- Produces: root scripts `pnpm test` (all packages), `pnpm typecheck`, `pnpm lint`; package `@skillcheck/engine` importable by the other packages as `workspace:*`.

- [ ] **Step 1:** Run `corepack enable pnpm && pnpm --version`. Expected: `9.x`.
- [ ] **Step 2:** Create the root files. `pnpm-workspace.yaml` lists `apps/*` and `packages/*`. `.gitignore` covers `node_modules`, `dist`, `.env`, `coverage`, `.claude/`. `tsconfig.base.json`: `strict`, `module`/`moduleResolution` `NodeNext`, `target` `ES2022`, `declaration`, `noUncheckedIndexedAccess`.
- [ ] **Step 3:** Write `packages/engine/test/smoke.test.ts`: `expect(ENGINE_VERSION).toBe('1')`, imported from `../src/index.js`. Run `pnpm --filter @skillcheck/engine test`. Expected: FAIL (`ENGINE_VERSION` not exported).
- [ ] **Step 4:** Export `export const ENGINE_VERSION = '1'` from `packages/engine/src/index.ts`. Run the test again. Expected: PASS.
- [ ] **Step 5:** `ci.yml`: on push and pull request, Ubuntu, Node from `.nvmrc`, `corepack enable`, `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`. Docker is available on GitHub's Ubuntu runners for Testcontainers.
- [ ] **Step 6:** Run `pnpm typecheck && pnpm test`. Expected: both pass.
- [ ] **Step 7:** Commit `chore: monorepo scaffold with engine package and CI`.

### Task 2: Engine · question-file types and validation

**Files:**
- Create: `packages/engine/src/types.ts`, `packages/engine/src/validate.ts`, `packages/engine/src/points.ts`
- Create: `packages/engine/test/validate.test.ts`, `packages/engine/test/conformance.test.ts`, `packages/engine/test/fixtures/valid/*.json`, `packages/engine/test/fixtures/invalid/*.json`
- Modify: `packages/engine/src/index.ts` (re-export)

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  export type QuestionType = 'RADIO' | 'CHECKBOX';
  export interface Question { id: string; title: string; code?: string; type: QuestionType; required?: boolean;
    options: string[]; correctAnswers: string[]; points: number; answerExplanation?: string }
  export interface Section { id: string; title: string; description?: string; timeLimitMinutes?: number;
    pickQuestions?: number; questions: Question[] }
  export interface CandidateField { title: string; type: 'TEXT'; required?: boolean }
  export interface ConcentrationComparison { early: string; late: string; warningDeclinePoints: number }
  export interface HrOnly { provisionalMinimumTotal?: number; minimumSectionPoints?: Record<string, number>;
    requiredCorrectQuestionIds?: string[]; concentrationComparison?: ConcentrationComparison; limitations?: string }
  export interface AssessmentFile { schemaVersion?: string; title: string; description?: string; isQuiz?: boolean;
    releaseGrades?: string; shuffleQuestions?: boolean; shuffleOptions?: boolean; totalTimeMinutes: number;
    totalPoints?: number; candidateFields?: CandidateField[]; sections: Section[]; hrOnly?: HrOnly }
  ```
- Produces (`validate.ts`): `validateAssessment(input: unknown): { ok: true; file: AssessmentFile } | { ok: false; errors: string[] }`. Returns every error (the UI caps the display).
- Produces (`points.ts`): `sectionCandidatePoints(s: Section): number` (pooled section: `pickQuestions × points of its questions`) and `candidateMaxPoints(f: AssessmentFile): number`.

The rules are the union of the prototype's `validate()` (`index.html` line 306) and the Python checker in `assessment-generator-prompt.md` (Phase 4): allowed keys at every level, types, unique ids, RADIO has exactly one answer, answers match options exactly, section times ≤ total, `pickQuestions` range and equal points, `totalPoints` equals `candidateMaxPoints`, `hrOnly` references exist and are outside pooled sections, concentration ranges match, and printable characters only (the checker's `OK_CHARS` ranges plus `\n`). Error wording follows the prototype's messages.

- [ ] **Step 1: Fixtures.**
  - `valid/`: `example.json` (copy of `examples/backend-developer-screening.json`), `support.json` and `dev.json` (the prototype's `SAMPLE` and `DEV` constants from `index.html`), and `romanian.json` (the example with the title `Dezvoltator backend – ș ț ă î`).
  - `invalid/`, each derived from `example.json`:
    - `pooled-required.json`: `requiredCorrectQuestionIds: ["A1"]`
    - `pool-unequal-points.json`: A2 points 3
    - `bad-total-type-chars.json`: `totalPoints: 8`, `shuffleOptions: "yes"`, `code` containing `→ ✓`
    - `unknown-key.json`: `"timer": 5` at the top level
    - `radio-two-answers.json`
    - `duplicate-ids.json`
    - `section-time-over-total.json`: section limits 3 + 6 > 8
    - `answer-trailing-space.json`: `correctAnswers: ["0 "]`
- [ ] **Step 2: Write the failing tests** in `validate.test.ts`:
  ```ts
  it.each(validFiles)('accepts %s', f => expect(validateAssessment(load(f)).ok).toBe(true));
  it.each(invalidFiles)('rejects %s', f => expect(validateAssessment(load(f)).ok).toBe(false));
  it('correct answer must match an option exactly', () => {
    const r = validateAssessment(load('invalid/answer-trailing-space.json'));
    expect(r.ok).toBe(false); if (!r.ok) expect(r.errors.join(' ')).toMatch(/A1.*not .*one of the options/);
  });
  it('rejects a required question inside a pool', () => { /* errors mention "A1" and "pickQuestions" */ });
  it('counts only drawn questions in pooled sections', () => {
    expect(candidateMaxPoints(load('valid/example.json'))).toBe(6);
    expect(candidateMaxPoints(load('valid/dev.json'))).toBe(14);
  });
  it('rejects non-objects', () => { for (const x of [null, [], 'x', 3]) expect(validateAssessment(x).ok).toBe(false); });
  ```
- [ ] **Step 3:** Run `pnpm --filter @skillcheck/engine test validate`. Expected: FAIL (module not found).
- [ ] **Step 4:** Implement `types.ts`, `points.ts` and `validate.ts` as specified.
- [ ] **Step 5:** Run the tests. Expected: PASS.
- [ ] **Step 6: Conformance test** (`conformance.test.ts`): read `../../assessment-generator-prompt.md` relative to the package root, extract the first ```` ```python ```` block into a temp file, run `python3 -I <tmp> <fixture>` for every fixture, and assert that `stdout.startsWith('COMPATIBLE')` equals `validateAssessment(...).ok`. Skip with a clear message if `python3` isn't on the PATH. Run it. Expected: PASS for all 12 fixtures.
- [ ] **Step 7:** Commit `feat(engine): question-file types, validation and checker conformance`.

### Task 3: Engine · drawing an attempt (pools and shuffles)

**Files:**
- Create: `packages/engine/src/draw.ts`, `packages/engine/src/rng.ts`, `packages/engine/test/draw.test.ts`

**Interfaces:**
- Produces: `seededRng(seed: string): () => number` (deterministic, values in [0, 1)); `drawAssessment(file: AssessmentFile, rng: () => number): AssessmentFile`, which returns a new object and never mutates `file`. The server stores the seed with the attempt (Plan 4).

- [ ] **Step 1: Write the failing tests:**
  ```ts
  it('draws pickQuestions questions per pooled section, in file order', () => {
    const d = drawAssessment(dev, seededRng('s1'));
    const a = d.sections[0]!.questions.map(q => q.id);
    expect(a).toHaveLength(2); expect([...a].sort()).toEqual(a); // file order kept when shuffleQuestions is false
  });
  it('is deterministic for a seed', () => expect(drawAssessment(dev, seededRng('x'))).toEqual(drawAssessment(dev, seededRng('x'))));
  it('different seeds give different draws over many tries', () => { /* 20 seeds → more than one distinct set */ });
  it('shuffles options but keeps the same set, and correctAnswers unchanged', () => { /* for every question */ });
  it('does not shuffle options when shuffleOptions is false', () => { /* support.json */ });
  it('does not mutate its input', () => { const c = structuredClone(dev); drawAssessment(dev, seededRng('y')); expect(dev).toEqual(c); });
  ```
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `seededRng`: hash the seed string with cyrb53 and feed it to mulberry32. Pools use a Fisher-Yates partial shuffle of indices, then sort the kept indices. `shuffleQuestions` and `shuffleOptions` are applied after the pool draw, in that order, as in the prototype's `makeAttempt` (`index.html` line 347).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(engine): seeded question pools and shuffles`.

### Task 4: Engine · the clock

**Files:**
- Create: `packages/engine/src/clock.ts`, `packages/engine/src/constants.ts`, `packages/engine/test/clock.test.ts`

**Interfaces:**
- Produces (`constants.ts`): `ONLINE_GRACE_MS = 5_000`, `OFFLINE_GRACE_MS = 60_000`.
- Produces (`clock.ts`):
  ```ts
  export interface AttemptClock { status: 'in_progress' | 'submitted'; startedAt: number; timeFactor: number;
    sectionIndex: number; sectionStartedAt: number; sectionTimes: Record<string, number>;
    submittedAt?: number; autoSubmitted?: boolean }
  export function startClock(now: number, timeFactor: number): AttemptClock;
  export function deadlines(f: AssessmentFile, c: AttemptClock): { total: number; section: number };
  export function advanceByClock(f: AssessmentFile, c: AttemptClock, now: number): { clock: AttemptClock; changed: boolean };
  export function nextSection(f: AssessmentFile, c: AttemptClock, now: number): AttemptClock;   // manual; on the last section it submits
  export function submit(f: AssessmentFile, c: AttemptClock, now: number, auto: boolean): AttemptClock;
  export function acceptsAnswer(f: AssessmentFile, c: AttemptClock, questionSectionIndex: number,
    arrivedAt: number, afterOffline: boolean): boolean;
  ```
  All functions are pure and return new objects. The time factor (1, 1.25, 1.5 or 2) multiplies the total and every section limit. A section's deadline is `min(total, sectionStartedAt + limit × factor)`.

- [ ] **Step 1: Write the failing tests** (`f` = `support.json`: total 6 min, sections A 2 min and B 4 min; `t0 = 1_000_000`):
  ```ts
  it('replays section deadlines before the total deadline', () => {
    const r = advanceByClock(f, startClock(t0, 1.25), t0 + 8 * 60_000);
    expect(r.clock.status).toBe('submitted'); expect(r.clock.autoSubmitted).toBe(true);
    expect(r.clock.sectionTimes).toEqual({ A: 150_000, B: 300_000 });
  });
  it('moves to the next section at its deadline', () => { /* now = t0 + 120_001, factor 1 → sectionIndex 1, sectionStartedAt t0+120_000 */ });
  it('does nothing before any deadline', () => { /* changed === false */ });
  it('manual nextSection records the real time used', () => { /* now t0+30_000 → sectionTimes.A 30_000 */ });
  it('accepts an answer 5 s late online but not 6 s', () => { /* section A deadline t0+120_000 */ });
  it('accepts an answer 60 s late after offline but not 61 s', () => {});
  it('rejects an answer for a section the candidate has left', () => {});
  ```
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `advanceByClock` loops at most `sections.length + 1` times: if the section deadline is before the total deadline and `now ≥ section` deadline, advance at that deadline; else if `now ≥ total`, submit automatically at the total deadline; else stop. `acceptsAnswer` advances the clock to `arrivedAt − grace` and accepts only if the attempt is still in progress there with `sectionIndex === questionSectionIndex`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(engine): server clock with deadline replay and answer grace`.

### Task 5: Engine · scoring and thresholds

**Files:**
- Create: `packages/engine/src/grade.ts`, `packages/engine/test/grade.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CheckLevel = 'ok' | 'warn' | 'fail' | 'info';
  export interface Check { level: CheckLevel; text: string }
  export interface QuestionResult { id: string; given: string[]; correct: boolean; points: number; max: number }
  export interface SectionResult { id: string; title: string; points: number; max: number; questions: QuestionResult[] }
  export interface GradeResult { total: number; max: number; sections: SectionResult[]; checks: Check[];
    result: 'ok' | 'warn' | 'fail' | null }
  export function gradeAttempt(drawn: AssessmentFile, answers: Record<string, string[]>): GradeResult;
  ```
  The rules, check texts and result logic are as in the prototype's `grade()` and `rangeIds()` (`index.html` lines 304 and 333): exact set match, no partial credit; a required question not in the drawn set gives an `info` check; concentration compares percentages and warns at a drop of at least `warningDeclinePoints`.

- [ ] **Step 1: Write the failing tests:** these reproduce the prototype's seeded results, so the engine and prototype agree:
  ```ts
  it('scores James 12/18, below thresholds', () => { /* support.json + the a-james answers from index.html seed() */
    const g = gradeAttempt(support, james); expect([g.total, g.max, g.result]).toEqual([12, 18, 'fail']); });
  it('scores Priya 18/18, meets thresholds', () => { /* … */ });
  it('CHECKBOX needs the exact set', () => { /* one of two correct → 0 points */ });
  it('no answer scores 0', () => {});
  it('pooled max counts only drawn questions', () => { /* drawn dev.json → max 14 */ });
  it('concentration warns at the threshold', () => { /* early 100 %, late 80 %, limit 20 → warn */ });
  ```
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `gradeAttempt`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(engine): scoring and hrOnly threshold checks`.

### Task 6: Engine · what the candidate may see

**Files:**
- Create: `packages/engine/src/public.ts`, `packages/engine/test/public.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PublicQuestion = Pick<Question, 'id' | 'title' | 'code' | 'type' | 'required' | 'options'>;
  export interface PublicSection { index: number; count: number; id: string; title: string; description?: string;
    timeLimitMinutes?: number; questions: PublicQuestion[] }
  export interface PublicIntro { title: string; description?: string; totalTimeMinutes: number; candidateFields: CandidateField[];
    sections: { title: string; questionCount: number; timeLimitMinutes?: number }[] }
  export function publicSection(drawn: AssessmentFile, index: number): PublicSection;
  export function publicIntro(file: AssessmentFile): PublicIntro;  // question counts after pools
  ```
- [ ] **Step 1: Write the failing tests:**
  ```ts
  it('never contains answer keys, points, explanations or hrOnly', () => {
    for (const f of allValidFixtures) { const d = drawAssessment(f, seededRng('k'));
      d.sections.forEach((_, i) => { const s = JSON.stringify(publicSection(d, i));
        expect(s).not.toMatch(/correctAnswers|answerExplanation|"points"|hrOnly|provisionalMinimumTotal/); }); }
  });
  it('intro counts drawn questions', () => expect(publicIntro(dev).sections[0]!.questionCount).toBe(2));
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement by copying only the allowed fields (an allow-list, not deleting keys). **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(engine): candidate-safe section and intro views`.

### Task 7: Database schema, migrations and workspace isolation

**Files:**
- Create: `apps/api/package.json` (name `@skillcheck/api`), `apps/api/tsconfig.json`, `apps/api/drizzle.config.ts`, `docker-compose.yml` (Postgres 16 on 5432, Mailpit on 1025/8025)
- Create: `apps/api/src/db/schema.ts`, `apps/api/src/db/client.ts`, `apps/api/src/db/rls.sql`, `apps/api/drizzle/` (generated migrations)
- Create: `apps/api/test/helpers/db.ts`, `apps/api/test/isolation.test.ts`

**Interfaces:**
- Produces (`schema.ts`, Drizzle, snake_case columns):
  - `workspaces`: `id` uuid pk, `name`, `plan` text default `'free'`, `status` text default `'active'`, `monthly_cap` int default 25, `brand_color` text default `'#0b57d0'`, `logo` jsonb null, `privacy_notice` text, `retention_months` int default 6, `created_at`.
  - `users`: `id` uuid pk, `name`, `email` citext unique, `password_hash`, `email_verified_at` null, `created_at`.
  - `memberships`: `workspace_id` → workspaces, `user_id` → users, `is_owner` bool, `created_at`, pk (`workspace_id`, `user_id`).
  - `sessions`: `id` text pk (SHA-256 of the token), `user_id`, `current_workspace_id` null, `expires_at`, `created_at`.
  - `email_tokens`: `id` text pk (SHA-256), `purpose` (`'verify' | 'reset' | 'member_invite'`), `email` citext, `user_id` null, `workspace_id` null, `invited_by` null, `expires_at`, `used_at` null.
- Produces (`client.ts`): `export type Db` (the Drizzle database) and `export type Tx` (a transaction); `createDb(url: string): Db`; `withWorkspace<T>(db: Db, workspaceId: string, fn: (tx: Tx) => Promise<T>): Promise<T>`, which runs `fn` in a transaction after `select set_config('app.workspace_id', $1, true)`.
- Produces (`test/helpers/db.ts`): `startTestDb(): Promise<{ adminDb: Db; appDb: Db; stop(): Promise<void> }>` using `@testcontainers/postgresql`, applying migrations and `rls.sql`.

`rls.sql` creates the role `skillcheck_app` (LOGIN, NOBYPASSRLS), grants it table access, and enables plus **forces** RLS on `workspaces` and `memberships` with this policy:

```sql
CREATE POLICY ws_isolation ON memberships
  USING (workspace_id = current_setting('app.workspace_id', true)::uuid)
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true)::uuid);
-- workspaces: same, on id
```

Migrations run as the database owner. The API connects as `skillcheck_app`. `users`, `sessions` and `email_tokens` are not workspace data and have no policy; only server code reaches them.

- [ ] **Step 1: Write the failing test:** `RLS hides other workspaces' rows`. As admin, insert workspaces A and B with one membership each. As `appDb` inside `withWorkspace(A)`: selecting memberships returns only A's; inserting a membership for B throws; selecting workspaces returns only A. Outside `withWorkspace`, selecting memberships returns 0 rows.
- [ ] **Step 2:** Run `docker compose up -d` and then `pnpm --filter @skillcheck/api test isolation`. Expected: FAIL.
- [ ] **Step 3:** Write the schema, generate the migration with `pnpm --filter @skillcheck/api drizzle-kit generate`, and write `rls.sql`, `client.ts` and the test helper.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): schema, migrations and workspace row-level security`.

### Task 8: API skeleton

**Files:**
- Create: `apps/api/src/config.ts`, `apps/api/src/app.ts`, `apps/api/src/server.ts`, `apps/api/src/http/errors.ts`, `apps/api/src/http/session.ts`, `apps/api/src/email/mailer.ts`, `apps/api/test/helpers/app.ts`, `apps/api/test/health.test.ts`
- Modify: `.env.example` (`DATABASE_URL`, `DATABASE_ADMIN_URL`, `SESSION_SECRET`, `APP_URL`, `SMTP_URL`, `MAIL_FROM`)

**Interfaces:**
- Produces: `buildApp(deps: { db: Db; mailer: Mailer; config: Config; now?: () => number }): FastifyInstance`, where `now` is injectable for tests.
- Produces: `interface Mailer { send(m: { to: string; subject: string; text: string; html?: string }): Promise<void> }`, `SmtpMailer`, and `MemoryMailer` (with `sent: Mail[]`) for tests.
- Produces (`session.ts`): a Fastify `preHandler` that loads the session from the `sc_session` cookie into `req.user` and `req.workspaceId`; `requireUser` and `requireMember` guards; `issueSession(reply, userId, workspaceId)`; `clearSession(reply)`.
- Produces (`errors.ts`): `HttpError(status, message)`. The error handler returns `{ error: message }`, logs details, and never leaks a stack trace in production.
- Produces (`test/helpers/app.ts`): `testApp(): Promise<{ app; mailer: MemoryMailer; db; clock: { now: number } }>`.

- [ ] **Step 1: Write the failing test:** `GET /api/health` returns 200 `{ ok: true }`; an unknown route returns 404 `{ error: 'Not found' }`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement with Fastify 5, `fastify-type-provider-zod`, `@fastify/cookie`, and `@fastify/rate-limit` (10 requests a minute per IP on `/api/auth/*`). **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): server skeleton, sessions, mailer and error handling`.

### Task 9: Sign-up, verification, sign-in and password reset

**Files:**
- Create: `apps/api/src/auth/routes.ts`, `apps/api/src/auth/service.ts`, `apps/api/src/auth/tokens.ts`, `apps/api/src/email/templates.ts`, `apps/api/test/auth.test.ts`

**Interfaces:**
- Produces (routes; bodies validated with zod; emails trimmed and compared case-insensitively):
  - `POST /api/auth/signup {companyName, name, email, password}` → 201 `{ userId, workspaceId }`, signs in, creates the workspace with the user as owner, and sends a verification email.
  - `POST /api/auth/verify {token}` → 200.
  - `POST /api/auth/signin {email, password}` → 200, or 401 `"Wrong email or password."`
  - `POST /api/auth/signout` → 204.
  - `POST /api/auth/password-reset/request {email}` → always 202, and sends an email only if the account exists.
  - `POST /api/auth/password-reset/confirm {token, password}` → 200 and ends all of that user's other sessions.
  - `GET /api/me` → `{ user: {id, name, email, emailVerified}, workspaces: [{id, name, isOwner}], currentWorkspaceId }`.
- Produces (`tokens.ts`): `createEmailToken(db, purpose, fields, ttlMs): Promise<string>` returns the raw token; `consumeEmailToken(db, purpose, raw, now): Promise<EmailTokenRow>` throws `HttpError(400, 'This link has expired or was already used.')`.
- Produces (`templates.ts`): `verifyEmail(link)`, `resetPassword(link)` and `memberInvite(workspaceName, inviterName, link)`, each returning `{ subject, text, html }`. Links are `${APP_URL}/verify?token=…`, `/reset/confirm?token=…` and `/join?token=…`.

- [ ] **Step 1: Write the failing tests:**
  ```ts
  it('signs up, creates workspace with owner, sends a verification link', async () => { /* 201; /api/me shows workspace isOwner; mailer.sent[0].text contains '/verify?token=' */ });
  it('signup rejects an existing email in any case', async () => { /* second signup 'ANA@example.com' → 409 "An account with this email already exists. Sign in instead." */ });
  it('rejects passwords shorter than 10 characters', async () => { /* 400 */ });
  it('verifies email once', async () => { /* 200 then 400 */ });
  it('signin wrong password gives the same message as unknown email', async () => {});
  it('reset token works once and expires after 1 hour', async () => { /* clock.now += 3_600_001 → 400 */ });
  it('password reset request does not reveal whether the account exists', async () => { /* both 202; mail only for existing */ });
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. Hash with argon2id (`@node-rs/argon2`). For an unknown email at sign-in, still run one hash so the response time doesn't reveal which emails exist. **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): sign-up, email verification, sign-in and password reset`.

### Task 10: Members and workspaces

**Files:**
- Create: `apps/api/src/workspaces/routes.ts`, `apps/api/src/workspaces/service.ts`, `apps/api/test/members.test.ts`

**Interfaces:**
- Produces (all require a signed-in member of the current workspace; database access goes through `withWorkspace`):
  - `GET /api/members` → `[{ userId, name, email, isOwner }]`.
  - `POST /api/members/invite {email}` → 202. Only allowed once the inviter's email is verified (403 `"Verify your email first."`). Sends `memberInvite`.
  - `POST /api/members/accept {token, name?, password?}` → 200. A new email creates the user (name and password required) and marks the email verified. A signed-in existing user joins with the token alone. Switches the session to that workspace.
  - `DELETE /api/members/:userId` → 204. Owner only, can't remove the owner. Any member may remove themselves unless they are the owner.
  - `POST /api/workspaces/current {workspaceId}` → 200 if a member, else 403 `"You are not a member of this workspace."`
  - `POST /api/workspaces/owner {userId}` → 200. Owner only, and the target must be a member.

- [ ] **Step 1: Write the failing tests:**
  ```ts
  it('invites a new person who joins with name and password', async () => {});
  it('an existing user joins a second workspace and can switch between them', async () => {});
  it('invite token is single-use', async () => {});
  it('unverified owner cannot invite', async () => {});
  it('cannot switch to or read a workspace you are not a member of', async () => { /* 403, and GET /api/members still lists only own workspace */ });
  it('only the owner removes others; owner cannot be removed; ownership can be handed over', async () => {});
  ```
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): member invitations, workspace switching and ownership`.

### Task 11: Web app with the account pages

**Files:**
- Create: `apps/web/package.json` (name `@skillcheck/web`), `apps/web/vite.config.ts` (dev proxy `/api` → `http://localhost:3000`), `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/api.ts`, `apps/web/src/theme/palette.ts`, `apps/web/src/theme/tokens.css`
- Create: `apps/web/src/pages/{SignUp,SignIn,Verify,ResetRequest,ResetConfirm,Join,Members}.tsx`, `apps/web/src/shell/AppShell.tsx`
- Create: `apps/web/test/palette.test.ts`, `apps/web/test/SignIn.test.tsx`

**Interfaces:**
- Consumes: the Task 9 and 10 routes.
- Produces: `palette(hex: string): Record<PaletteKey, [light: string, dark: string]>`, ported from the prototype's `toOklch`, `fromOklch` and `palette` (`index.html` around line 220), with `PaletteKey` = `pr | onpr | prc | onprc | sec | onsec | ter | terc | onterc | bg | sf | sc | sch | hero1 | hero2`; and `applyBrand(hex: string): void`, which writes the `#brandcss` style element.
- `tokens.css` is the prototype's `:root` tokens and base component styles (buttons, text fields, cards, rail, top bar), so the pages look like the prototype.
- Routes: `/signup`, `/signin`, `/verify`, `/reset`, `/reset/confirm`, `/join`, and `/app` (shell with rail and top bar, workspace switcher, sign-out, a "Verify your email" banner when unverified, and a placeholder "Projects come in the next release" page) plus `/app/members`.

- [ ] **Step 1: Write the failing tests:**
  ```ts
  it('palette returns light and dark hex values for every key', () => {
    const p = palette('#00897b'); for (const [l, d] of Object.values(p)) { expect(l).toMatch(/^#[0-9a-f]{6}$/); expect(d).toMatch(/^#[0-9a-f]{6}$/); } });
  it('grey brand gives a neutral palette', () => { /* palette('#777777').pr light has r≈g≈b within 2 */ });
  it('sign-in shows the server error message', async () => { /* mock fetch 401 → text 'Wrong email or password.' visible */ });
  ```
- [ ] **Step 2:** Run `pnpm --filter @skillcheck/web test`. Expected: FAIL. **Step 3:** Implement with Vitest, Testing Library and jsdom. **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Manual check.**
  1. Run `docker compose up -d`, `pnpm --filter @skillcheck/api dev` and `pnpm --filter @skillcheck/web dev`.
  2. Sign up, open the verification email in Mailpit (http://localhost:8025) and click the link.
  3. Invite a second email, open that link in a private window and join.
  4. Switch between workspaces and sign out.

  Expected: every step works, with no console errors.
- [ ] **Step 6:** Commit `feat(web): account pages, app shell and brand palette`.

---

## Done means

- `pnpm typecheck && pnpm test` pass locally and in CI.
- The engine passes its conformance test against the prompt's Python checker on all fixtures.
- A person can sign up, verify, invite a colleague, and both can use the same workspace, with no data visible across workspaces.
