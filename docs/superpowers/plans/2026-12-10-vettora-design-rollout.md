# Vettora design rollout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the app in line with the approved design canvas: the Vettora brand on every page, the two-panel auth pages, the AI assessment guide, Owner/Admin/Member roles, and a real member-invitations list with expiry, resend, cancel and copy link.

**Architecture:** Web-only restyles first (Tasks 1–4), then roles (Tasks 5–6), then invitations (Tasks 7–8), which build on the role column, and finally the remaining page restyles (Task 9). Member invitations move from hashed `email_tokens` rows to a `member_invitations` table under RLS, with HMAC links re-derivable like candidate links (`candidates/links.ts`), so a link can be copied at any time and revoked by row state.

**Tech Stack:** pnpm monorepo, TypeScript ESM, Node 22. API: Fastify 5, zod, Drizzle (migrations in `apps/api/drizzle/`, generated with `pnpm --filter api drizzle-kit generate`), Postgres with forced RLS (`withWorkspace`, `apps/api/src/db/rls.sql`), Vitest with Postgres in Docker. Web: React 18, Vite, React Router, TanStack Query, Lucide via `ui/Icon.tsx`, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md` (to be amended by Task 5). Design: the artboards in `docs/design/2026-12-10-canvas/*.dc.html` (inline-styled HTML; ignore the `<x-dc>`/`<helmet>`/DCLogic wrapper, the markup and copy are the design). Differences between design and code, per screen: `docs/design/2026-12-10-gap-analysis.md` (its "C#" recommendations are superseded by the Owner decisions below).

## Global Constraints

**Owner decisions (2026-12-10, binding):**
- Roles are **Owner / Admin / Member**. Owner: everything. Admin: everything except deleting the organization and handing over ownership; invites, removes and changes the role of Admins and Members (never the owner); edits organization settings. Member: projects, candidates, evaluations; **may invite colleagues, as Member only**; sees the member list read-only.
- On migration every existing non-owner member becomes **Admin**.
- After a handover the previous owner becomes **Admin**.
- **Copy link stays** for member invitations. An account created by accepting an invitation starts **unverified** (`emailVerifiedAt` null) and gets the existing verify-email flow; it still joins the organization at once.
- If the invitation email cannot be sent, the invitation is **kept with state `not_sent`**, listed with Resend and Copy link; the dialog shows `Invitation saved, but the email couldn't be sent. Resend it or copy the link and send it yourself.` No 500.
- Vettora mark (`/brand/vettora-icon.svg`) on every page: app rail, auth pages. Candidate pages: the company logo slot shows only the uploaded company logo, otherwise **nothing** (no Vettora fallback, no placeholder icon); Welcome, Test and Thank-you pages get a small "Powered by Vettora" footer with the mark.
- Auth pages: two-panel layout, left the dark brand panel with the website hero copy, right the form card; primary button uses the website button gradient.
- Toasts use the website colours: background `#121a33`, text `#f5f7ff`, success check in a `linear-gradient(135deg,#7a35f0,#087cfa)` circle, action text `#86b4ff`.
- New project dialog: "Start from a template" is collapsible, closed by default. The description field is labelled `Description (internal)` with the hint `Only members of your organization see this, never candidates.`
- Platform companies table: a `Status` column (Active / Blocked / Deleted pills) and actions as icon buttons in fixed slots with hover/focus labels `Reset usage`, `Block company`, `Unblock company`.
- Assessment tab: the first section is a collapsible card, closed by default, `How to create an assessment with an AI assistant`, with 4 steps and View / Copy / Download of the prompt.

**Calls made by the planner (owner may override; recorded so reviewers can check them):**
- Invite dialog defaults to **Member**. Members see the dialog without the Admin option; the API rejects `role: "admin"` from a Member with 403 `Only admins can invite admins.`
- Members see the Invitations section; they can resend, copy and cancel **only invitations they sent**. Owner and Admins act on all.
- Row menus: the owner's own row has no menu. Other rows, for Owner/Admin: `Make admin` / `Make member`, `Make owner` (owner only), `Remove`. Your own non-owner row: `Leave`. Members see no row menu except `Leave` on their own row.
- Inviting an email that has a pending (not accepted, not revoked) invitation updates its role and resends it; no second row.
- Expired invitations stay listed with an `Expired <d MMM>` pill and Resend for **30 days**, then the hourly sweep deletes them; accepted and revoked rows are deleted by the same sweep after 30 days.
- The Invitations "Invited" column shows the last send date and the original inviter.
- An existing member who accepts an invitation keeps their current role.
- Delete organization: owner only.
- Thresholds heading: `Thresholds (not shown to candidates)`.
- AI guide copy: no "about 20 minutes"; the note reads `If the assistant can run code, it checks the file with the checker included in the prompt. Vettora checks it again when you upload it. Review the questions before you use them for hiring.`; file size is computed at build time, no "updated" date; download filename `vettora-assessment-prompt.md`.
- Platform: no `Reset usage` for deleted companies (button slot left empty; API returns 409 `This company is deleted.`).
- User-facing wording uses **organization** (not workspace/organisation). Code identifiers are unchanged.
- The default privacy notice's "deleted when the hiring process ends" becomes "kept for the period the company has set, then deleted".

**Project rules:**
- Invitation TTL stays `MEMBER_INVITE_TTL_MS` = 7 days.
- Every new workspace table gets RLS in `apps/api/src/db/rls.sql` like the existing workspace tables, and is purged by `deleteWorkspace`.
- Member links use a key domain distinct from candidate links, so a candidate token never validates as a member token and vice versa.
- No email addresses, project IDs or secrets in commits (public repo). Commit with the repository's GitHub noreply identity.
- `pnpm typecheck` and `pnpm test` green after every task; Playwright e2e for tasks touching flows (`pnpm --filter web e2e`).

## Review Focus

1. **A Member crafting API calls** (role `admin` in invite, `PATCH /api/members/:id`, settings writes, cancelling someone else's invitation) must get 403 — not just hidden buttons. Tests in Tasks 5 and 7.
2. **A copied link after cancel, accept or expiry** must show the existing "This invitation is no longer valid." message, and a candidate token pasted into `/join` must be rejected. Tests in Task 7.
3. **Mail outage during invite/resend** leaves exactly one `not_sent` row, returns 201/200 with `emailSent: false`, and logs codes only (no address). Test in Task 7.
4. **Last admin / owner edge cases:** an Admin cannot change the owner's role or remove the owner; the owner cannot demote themselves; handing over ownership leaves exactly one owner and makes the previous owner Admin. Tests in Task 5.
5. **Invitation for an address that becomes a member some other way** (e.g. accepted a second link, or already a member): accept keeps the existing role, and the pending row is marked accepted, not left dangling. Test in Task 7.

---

### Task 1: Brand shell and toast

**Files:**
- Modify: `apps/web/src/shell/AppShell.tsx` (rail logo), `apps/web/src/pages/take/Hero.tsx`, `apps/web/src/pages/take/TestPage.tsx`, `apps/web/src/pages/take/ThankYou.tsx` (or wherever the thank-you view lives), `apps/web/src/ui/Toast.tsx`, `apps/web/src/theme/tokens.css`, `apps/web/src/ui/Icon.tsx` (if a check icon is missing)
- Create: `apps/web/src/ui/PoweredBy.tsx`
- Test: `apps/web/src/ui/Toast.test.tsx`, `apps/web/src/pages/take/Hero.test.tsx` (create if absent; follow existing web unit test setup, or Playwright if there is none)

**Interfaces:**
- Produces: `Toast({ message })` where `ToastMessage = { text: string; at: number; tone?: "success" | "info"; action?: { label: string; onClick: () => void } }`. Shown 6 s; the timer pauses while the toast has hover or focus. Tasks 6 and 8 use `action`.
- Produces: `<PoweredBy />` — `Powered by` + mark + `Vettora`, linking to `https://vettora.app`.

- [ ] **Step 1:** Write failing tests: `Toast renders an action button that calls onClick`; `Toast stays while focused and hides 6 s after blur`; `Hero renders no logo element when logoUrl is null` (assert no `img` and no fallback icon in the logo slot); `Hero renders the company logo when logoUrl is set`.
- [ ] **Step 2:** Run them, expect FAIL.
- [ ] **Step 3:** Implement: rail and AuthCard use `<img src="/brand/vettora-icon.svg" alt="Vettora">`; remove the `fact_check` fallback in Hero/TestPage (render nothing, and no empty box); add `PoweredBy` to Welcome, Test and Thank-you footers; restyle `.toast` with the website colours from Global Constraints, success icon, action button.
- [ ] **Step 4:** Run tests, `pnpm typecheck`, e2e smoke of a candidate flow. Expect PASS.
- [ ] **Step 5:** Commit `feat(web): Vettora mark, empty company logo slot, Powered by footer, toast restyle`.

### Task 2: Two-panel auth pages

**Files:**
- Modify: `apps/web/src/pages/AuthCard.tsx` (+ its CSS), and the pages using it (SignIn, SignUp, ChooseWorkspace, Verify, ResetRequest, ResetConfirm, Join) only where layout needs it
- Reference: `docs/design/2026-12-10-canvas/AuthSignIn.dc.html`, `AuthSignUp.dc.html`, `apps/web/src/pages/landing/Landing.tsx` (hero copy), `landing.css` (colours, gradients)

**Interfaces:**
- Produces: `AuthCard` keeps its props; it renders a left `aside` brand panel (logo mark + "Vettora", pill `Free during early access`, headline `Timed skill assessments` / `for the people you hire.` in the gradient text, the lead paragraph, three checks `The server keeps the time`, `Every answer saved as it's given`, `Privacy notice and consent`, fine print `No card needed. Up to 25 candidates a month while Vettora is in early access.`) and the form card on the right. Below 900 px the brand panel collapses to a slim header with the mark.

- [ ] **Step 1:** Extend the existing auth e2e: `sign-in page shows the brand panel headline and the form`; at 390 px width the form is visible without scrolling past the brand panel.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement the layout; copy text verbatim from Landing.tsx (import shared strings rather than duplicating if Landing exports them; otherwise export them from a small `brand/copy.ts` used by both). Primary auth buttons use `linear-gradient(120deg,#7a35f0,#4430f4 55%,#1f5fe0)`.
- [ ] **Step 4:** Run e2e + typecheck, PASS. Check contrast of text on the navy panel (≥ 4.5:1).
- [ ] **Step 5:** Commit `feat(web): two-panel auth pages with the website brand panel`.

### Task 3: Small UI fixes

**Files:**
- Modify: `apps/web/src/pages/projects/ProjectDialog.tsx`, `apps/web/src/pages/projects/AssessmentView.tsx` (thresholds heading), `apps/web/src/pages/platform/PlatformPage.tsx`, `apps/web/src/ui/Icon.tsx`, `apps/api/src/platform/service.ts` (`resetUsage`), `apps/api/src/attempts/service.ts` (`DEFAULT_PRIVACY_NOTICE`), user-facing strings containing "workspace"/"Organisation" in `apps/web/src/**` and API error messages
- Test: `apps/api/test/platform.test.ts`, web e2e for the dialog

**Interfaces:**
- Produces: `POST` reset-usage on a deleted company → 409 `This company is deleted.`

- [ ] **Step 1:** Failing tests: `reset usage of a deleted company is rejected with 409`; e2e `new project dialog hides templates until "Start from a template" is expanded` (button has `aria-expanded="false"` initially); `platform companies table shows a Status column`.
- [ ] **Step 2:** Run, FAIL.
- [ ] **Step 3:** Implement per Global Constraints (collapsible templates with a count hint, description label + hint, thresholds heading, Status column, icon buttons in fixed slots with `aria-label` and a CSS tooltip shown on hover and `:focus-visible`, hidden reset for deleted). Rename user-facing "workspace"/"Organisation" to "organization"; update tests that assert those strings. Reword `DEFAULT_PRIVACY_NOTICE`.
- [ ] **Step 4:** `pnpm test`, typecheck, e2e. PASS.
- [ ] **Step 5:** Commit `feat: collapsible templates, platform status column and icon actions, organization wording`.

### Task 4: AI assessment guide

**Files:**
- Create: `apps/web/src/pages/projects/AssessmentGuide.tsx`
- Modify: the Assessment tab container (`ProjectPage.tsx` / `AssessmentView.tsx`) to render it first; `apps/web/vite.config.ts` (`server.fs.allow` for the repo root so `?raw` import of `../../assessment-generator-prompt.md` works); `apps/web/src/vite-env.d.ts` if a `?raw` type is needed
- Test: web e2e `assessment-guide.spec.ts`

**Interfaces:**
- Produces: `<AssessmentGuide />` — no props. The prompt text is loaded with a dynamic `import("…/assessment-generator-prompt.md?raw")` on first open; size label computed from the text (`(bytes/1024).toFixed(0) + " KB"`, line count). Copy uses the same clipboard helper as the candidate copy-link (WebKit `ClipboardItem`, else `writeText`). Download uses a Blob URL with filename `vettora-assessment-prompt.md`.

- [ ] **Step 1:** Failing e2e: guide is collapsed on load; expanding shows the 4 steps (`Get the prompt`, `Paste it in an AI chat`, `Answer its questions`, `Upload the file`); `View` shows a `<pre>` whose text starts with `# Role`; `Copy` puts text starting with `# Role` on the clipboard and shows `Prompt copied. Paste it as the first message in your AI chat.`; `Download` triggers a download named `vettora-assessment-prompt.md`.
- [ ] **Step 2:** Run, FAIL.
- [ ] **Step 3:** Implement per the ProjectAssessment artboard and the copy in Global Constraints. Check the Docker build still sees the file (the Dockerfile copies the repo).
- [ ] **Step 4:** e2e, typecheck, `pnpm --filter web build`. PASS; the prompt is in its own chunk, not the main bundle.
- [ ] **Step 5:** Commit `feat(web): AI assessment guide with prompt view, copy and download`.

### Task 5: Roles — database and API

**Files:**
- Modify: `apps/api/src/db/schema.ts` (`memberships.role`), new migration `apps/api/drizzle/0009_member_roles.sql` (column `role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member'))`, then `UPDATE memberships SET role = 'admin' WHERE NOT is_owner`), `apps/api/src/http/session.ts`, `apps/api/src/workspaces/service.ts`, `apps/api/src/workspaces/settings.ts`, `apps/api/src/workspaces/routes.ts`, `apps/api/src/auth/routes.ts` (`/api/me`), spec §3, §5.1, §7 and README (roles paragraph)
- Test: `apps/api/test/members.test.ts`, `apps/api/test/roles.test.ts` (new)

**Interfaces:**
- Produces: `type Role = "owner" | "admin" | "member"` (owner derived from `is_owner`; stored `role` is ignored for the owner).
- Produces: `requireAdmin` preHandler (owner or admin, else 403 `Only admins can do this.`) in `http/session.ts`; `req.role: Role` set by `requireMember`.
- Produces: `listMembers` returns `{ userId, name, email, role: Role, joinedAt: string }[]`; `/api/me` workspaces include `role`.
- Produces: `PATCH /api/members/:userId { role: "admin" | "member" }` → 204; `changeRole(deps, actorId, workspaceId, userId, role)`.
- Changes: remove-other-member, settings writes (`PATCH /api/settings`, logo PUT/DELETE) → `requireAdmin`; `transferOwnership` sets the previous owner `role = 'admin'`; delete organization and erase-for-blocked stay owner-only.

- [ ] **Step 1:** Failing tests: `migration makes existing non-owners admin`; `member cannot change settings (403)`; `admin can change settings`; `admin can remove a member and another admin`; `admin cannot remove or change the owner (403)`; `owner cannot change own role (400 "The owner's role can't be changed.")`; `member cannot PATCH roles (403)`; `handover makes the previous owner admin and leaves one owner`; `listMembers returns role and joinedAt`; `/api/me returns role per organization`.
- [ ] **Step 2:** Run, FAIL.
- [ ] **Step 3:** Implement. Generate the migration with drizzle-kit, then append the `UPDATE`. Update spec and README wording for roles.
- [ ] **Step 4:** `pnpm test` (all API tests), typecheck. PASS.
- [ ] **Step 5:** Commit `feat(api): owner, admin and member roles`.

### Task 6: Roles — web

**Files:**
- Modify: `apps/web/src/api.ts` (`Member`, me types, `changeRole`), `apps/web/src/pages/Members.tsx` (members table part), `apps/web/src/pages/settings/SettingsPage.tsx` (`canManage = role !== "member"`; delete section owner-only), `apps/web/src/pages/ChooseWorkspace.tsx` (role under the name)
- Reference: `docs/design/2026-12-10-canvas/Main.dc.html` (members table)
- Test: web e2e `members.spec.ts` (extend)

**Interfaces:**
- Consumes: Task 5 API; `MenuButton` for row menus; `Toast` from Task 1.

- [ ] **Step 1:** Failing e2e: members table shows Role pills (Owner/Admin/Member) and Joined; owner row has no menu; an admin's menu on a member row offers `Make admin`, `Remove`; a member sees no row menus except `Leave` on their own row; a member sees Settings read-only.
- [ ] **Step 2:** Run, FAIL.
- [ ] **Step 3:** Implement the members table per the artboard (avatar initials, name + "(you)", email, Role pill colours: Owner `#f1e3ff`/`#2c0b4d`, Admin `#c2e7ff`/`#001d35`, Member `#f0f4f9`/`#444746`). Confirmations use the existing confirm dialog, not `window.confirm`, if one exists; otherwise keep `window.confirm`.
- [ ] **Step 4:** e2e, typecheck. PASS.
- [ ] **Step 5:** Commit `feat(web): roles on the members page and settings`.

### Task 7: Member invitations — database and API

**Files:**
- Modify: `apps/api/src/db/schema.ts`, new migration `0010_member_invitations.sql`, `apps/api/src/db/rls.sql`, `apps/api/src/workspaces/service.ts` (`inviteMember`, `acceptInvite`, `deleteWorkspace`), `apps/api/src/workspaces/routes.ts`, `apps/api/src/email/templates.ts` (role in the email), `apps/api/src/sweep.ts` / `jobs/sweep.ts`
- Create: `apps/api/src/workspaces/invite-links.ts`
- Test: `apps/api/test/member-invitations.test.ts` (new), `members.test.ts` (accept path), `isolation.test.ts` (RLS), `delete-workspace.test.ts`

**Interfaces:**
- Produces table `member_invitations`: `id uuid pk`, `workspace_id uuid fk`, `email citext`, `role text check in (admin, member)`, `invited_by uuid fk users`, `created_at`, `sent_at timestamptz null`, `expires_at`, `accepted_at null`, `revoked_at null`; unique partial index on `(workspace_id, email)` where `accepted_at IS NULL AND revoked_at IS NULL`. RLS: members of the workspace read/write, like `memberships`.
- Produces `invite-links.ts`: `signInviteLink(secret, workspaceId, invitationId): string`, `readInviteLink(secret, token)`, `inviteUrl(appUrl, token) = ${appUrl}/join?token=…` — same construction as `candidates/links.ts` but a different key label.
- Produces endpoints:
  - `POST /api/members/invite { email, role }` → 201 `{ invitation: Invitation, link: string, emailSent: boolean }` (existing pending row for the email: role updated, resent, 200).
  - `GET /api/members/invitations` → `Invitation[]` = `{ id, email, role, invitedBy: { id, name }, sentAt: string | null, expiresAt, state: "pending" | "not_sent" | "expired" }` (pending + not_sent + expired ≤ 30 days).
  - `GET /api/members/invitations/:id/link` → `{ link }`.
  - `POST /api/members/invitations/:id/resend` → `{ invitation, emailSent }`; new `expires_at = now + 7 d`; counts toward the invite rate limit.
  - `DELETE /api/members/invitations/:id` → 204 (sets `revoked_at`).
  - `GET /api/members/join-preview?token=` (public) → `{ organization, inviter, role, email }` or 410 `This invitation is no longer valid.`
  - Permission: Owner/Admin on all invitations; Member only on rows with `invited_by = self`, and only `role: "member"` on invite (403 `Only admins can invite admins.`).
- Changes: `acceptInvite` reads `member_invitations` by token; new accounts get `emailVerifiedAt = null`; inserts membership with the invited role unless already a member (keep role); sets `accepted_at`. Send failures are caught (`MailError`), logged with codes only, `sent_at` stays null → state `not_sent`. Old `email_tokens` `member_invite` rows are not migrated (pending ones keep working through the old path until they expire; remove that path in a follow-up after 7 days — add a dated note to `todo.md`).

- [ ] **Step 1:** Failing tests: `invite creates a pending invitation with role and returns a link`; `member inviting an admin gets 403`; `member can cancel own invitation but not another's (403)`; `re-inviting a pending email updates role and resends, no duplicate row`; `mail failure returns emailSent false and state not_sent, no 500`; `copied link works after resend and fails after cancel/accept/expiry with 410`; `candidate token is rejected by /join-preview and accept`; `account created from an invitation is unverified`; `existing member accepting keeps their role and the invitation is marked accepted`; `invitations of another workspace are invisible (RLS)`; `sweep deletes expired/accepted/revoked rows older than 30 days`; `deleteWorkspace removes invitations`.
- [ ] **Step 2:** Run, FAIL.
- [ ] **Step 3:** Implement. Invitation email states the role and the expiry date.
- [ ] **Step 4:** `pnpm test`, typecheck. PASS.
- [ ] **Step 5:** Commit `feat(api): member invitations with roles, copyable links, resend and cancel`.

### Task 8: Member invitations — web

**Files:**
- Modify: `apps/web/src/api.ts`, `apps/web/src/pages/Members.tsx`, `apps/web/src/pages/Join.tsx`
- Create: `apps/web/src/pages/members/InviteDialog.tsx`, `apps/web/src/pages/members/InvitationsTable.tsx`
- Reference: `docs/design/2026-12-10-canvas/Main.dc.html`, `InviteDialog.dc.html`, `AuthJoin.dc.html`
- Test: web e2e `members.spec.ts`, `join.spec.ts`

**Interfaces:**
- Consumes: Task 7 endpoints, Task 1 `Toast` with `action`.

- [ ] **Step 1:** Failing e2e: `Invite member` opens a dialog with Email and role cards (Member preselected; Admin card absent for Members) and the line `The link works for 7 days, until <date>.`; sending shows toast `Invitation sent to <email>` with `Copy link`; the Invitations section lists email, role, `Invited <date> by <name>`, `Expires <date>` / `in N days`, and an `Expired <d MMM>` pill with Resend; with the mailer failing, the dialog shows the not-sent message and the row shows `Not sent` with Resend; Cancel removes the row; Join page shows organization, inviter, role and the email read-only.
- [ ] **Step 2:** Run, FAIL.
- [ ] **Step 3:** Implement per the artboards. Errors from the API show inside the dialog (`role="alert"`), the dialog stays open.
- [ ] **Step 4:** e2e, typecheck. PASS.
- [ ] **Step 5:** Commit `feat(web): invite dialog with roles and the invitations list`.

### Task 9: Restyle the remaining pages

**Files:**
- Modify: CSS in `apps/web/src/theme/tokens.css` and markup only where needed in Projects, Project Evaluations tab, Evaluation detail, Candidates, Settings, and candidate Welcome/Test/Thank-you pages
- Reference: matching artboards in `docs/design/2026-12-10-canvas/`

**Interfaces:** none new; no behaviour change. The app chrome keeps using the organization's brand colour (spec 5.7); only auth pages and toasts use Vettora colours.

- [ ] **Step 1:** Take before screenshots of each page with the local test data (Playwright, 1440 px).
- [ ] **Step 2:** Restyle page by page; after each page run the existing e2e for it.
- [ ] **Step 3:** After screenshots; compare side by side with the artboards; list any intentional difference in the commit message.
- [ ] **Step 4:** `pnpm test`, typecheck, full e2e. PASS.
- [ ] **Step 5:** Commit `style(web): align workspace and candidate pages with the design`.

---

## Out of scope

Drawn-but-not-requested states stay as they are today: verify and DPA banners, cap-reached notice, blocked-company screen, empty/loading states, New candidate and Edit project dialogs, question editor, erase dialogs, Preview as candidate. The legal page's data region stays driven by `VITE_DATA_REGION` (confirm the production value separately). A `{name}` placeholder in the welcome message is not added.
