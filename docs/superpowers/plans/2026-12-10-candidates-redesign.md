# Candidates redesign, Lucide icons and profile menu — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Material icons with Lucide app-wide, add a profile menu with Sign out, styled filter menus, and the redesigned Candidates page with copy-link and Download CSV.

**Architecture:** One shared `<Icon name>` (lucide-react) and one shared `MenuButton` popover in `apps/web/src/ui/`; the shell and the Candidates page use them. Import CSV is removed end to end.

**Tech Stack:** React 18, TanStack Query, Vite, vitest + Testing Library, lucide-react; Fastify API (route removal only).

**Spec:** `docs/superpowers/specs/2026-12-10-candidates-redesign-design.md` (mockup: `.superpowers/brainstorm/2809793-1796887037/content/candidates-redesign.html`)

## Global Constraints
- Lucide only (`lucide-react`); no Material Symbols font, no `.ms` spans, no Google Fonts request for icons (Roboto link stays).
- Copy (verbatim): "Download CSV", "New candidate", "Delete by email…", "Search by name or email", "Status: {label}" with label "All" by default, "Copy invitation link", "Invitation link copied", "Invite", "Invite to another project", "Resend invitation", "Edit", "Delete", "Sign out", "Switch organization".
- Accessibility: menus are `role="menu"` with `menuitem`/`menuitemradio`, open on click/Enter/Space, arrow keys move, Escape closes and returns focus to the button; icon-only buttons have `aria-label`.
- The repo is public: test data uses `example.test`; no real emails or ids.
- Commits: `sciobanu <5318270+sciobanu@users.noreply.github.com>`, Conventional Commits, trailers `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01GppsBiu1LQYUrTyYY3suMT`.

## Review Focus
- A candidate with two live invitations: the copy button asks which project, and copies the right link.
- Expired / submitted / cancelled invitations: no copy button for those.
- Download CSV with a filter and a search applied exports only the visible rows; a name starting with "=" is guarded.
- Keyboard: opening the profile menu and the status filter, choosing with arrows/Enter, Escape returns focus.
- The landing site (prerendered) still builds and renders icons without the Material font.

---

### Task 1: Lucide icons everywhere and the shared menu button

**Files:**
- Create: `apps/web/src/ui/Icon.tsx`, `apps/web/src/ui/MenuButton.tsx`
- Modify: every file with a local `Icon` or a `<span className="ms">` (grep `className="ms"` and `const Icon` under `apps/web/src`), `apps/web/src/pages/landing/icons.tsx` (use Lucide), `apps/web/index.html` (drop Material Symbols from the fonts URL), `apps/web/src/theme/tokens.css` (`.ms` rule, `details.card>summary::after` chevron as an inline SVG background or a pseudo-element without the font; rounded native `select` style), `apps/web/package.json` (`lucide-react`)
- Test: `apps/web/test/Icon.test.tsx`, `apps/web/test/MenuButton.test.tsx`, existing tests that query `.ms` text

**Interfaces:**
- Produces: `Icon({ name, size?, className? }: { name: IconName; size?: number; className?: string })` renders an `aria-hidden` Lucide SVG; `IconName` is the union of every name used in the app today (Material names, e.g. `"arrow_back"`, `"visibility"`, `"check_circle"`) mapped to Lucide components, plus new names `"link"`, `"more_vert"`, `"filter"`, `"user_plus"`, `"log_out"`, `"building"`, `"eraser"`, `"pencil"`, `"trash"`, `"chevron_down"`, `"folder"`, `"users"`, `"user_cog"`, `"settings"`, `"shield"`, `"folder_kanban"`.
- Produces: `MenuButton({ label, icon?, items, variant?, align?, ariaLabel? })` where `items: MenuItem[]`, `MenuItem = { label: string; icon?: IconName; onSelect: () => void; checked?: boolean; count?: number; danger?: boolean; disabled?: boolean } | { separator: true } | { heading: string; sub?: string }`; `variant: "pill" | "icon" | "profile"`.

- [ ] **Step 1: Write failing tests.** `Icon.test.tsx`: `every icon name used in the app renders an svg` (iterate the map), `icons are hidden from screen readers`. `MenuButton.test.tsx`: `opens on click and lists items as menuitems`, `arrow keys move and Enter selects`, `Escape closes and returns focus to the button`, `checked items are menuitemradio with aria-checked`. Also update tests that read icon text.
- [ ] **Step 2:** `pnpm --filter @skillcheck/web test` → FAIL.
- [ ] **Step 3:** Implement; replace every local icon and `.ms` span with `<Icon>`; rail icons: Projects `folder_kanban`, Candidates `users`, Members `user_cog`, Settings `settings`, Platform `shield`.
- [ ] **Step 4:** `pnpm --filter @skillcheck/web test`, `pnpm typecheck`, `pnpm --filter @skillcheck/web build`, and the site build `VITE_APP_URL=https://app.example.test VITE_SITE_URL=https://example.test VITE_DATA_REGION=europe-west1 pnpm --filter @skillcheck/web build:site`; `grep -rn "Material\|className=\"ms\"" apps/web/src apps/web/index.html` returns nothing. PASS.
- [ ] **Step 5: Commit** `feat(web): Lucide icons everywhere and a shared menu button`.

### Task 2: Profile menu in the top bar

**Files:**
- Modify: `apps/web/src/shell/AppShell.tsx`, `apps/web/src/theme/tokens.css`
- Test: `apps/web/test/AppShell.test.tsx`

**Interfaces:**
- Consumes: `MenuButton` (variant `"profile"`), `Icon`.

- [ ] **Step 1: Failing tests:** `the profile menu shows name, email and Sign out`; `Sign out from the profile menu signs out`; `organizations are listed in the profile menu and switching works` (checked = current); `there is no separate Sign out link or Workspace select`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Top bar: organization name on the left (with logo as today); right: a profile button (initials avatar + name + chevron, `aria-label="Account"`) opening: heading (name, email); when the user has more than one organization, a "Switch organization" heading and one `menuitemradio` per organization; separator; "Sign out" (`log_out`).
- [ ] **Step 4:** web tests + typecheck PASS.
- [ ] **Step 5: Commit** `feat(web): profile menu with organizations and sign out`.

### Task 3: Candidates page redesign, copy link, Download CSV; remove import

**Files:**
- Modify: `apps/web/src/pages/candidates/CandidatesPage.tsx`, `apps/web/src/pages/candidates/InvitationChip.tsx` (or fold into the row), `apps/web/src/theme/tokens.css`, `apps/web/src/api.ts` (drop `importCandidates`), `apps/api/src/candidates/routes.ts` + service (drop import), README if it mentions import
- Create: `apps/web/src/pages/candidates/csv.ts`
- Delete: `apps/web/src/pages/candidates/ImportDialog.tsx`, import tests (API and web)
- Test: `apps/web/test/CandidatesPage.test.tsx`, `apps/web/test/candidatesCsv.test.ts`

**Interfaces:**
- Consumes: `Icon`, `MenuButton`; existing `getInvitationLink(invitationId)`, `candidateStatus` (pages/candidates/status.ts).
- Produces: `candidatesCsv(rows: CandidateView[], now: number): string` with header `Name,Email,Status,Projects,Extra time` (Projects joined with "; "), typed-text formula guard like `pages/evaluations/csv.ts`.

- [ ] **Step 1: Failing tests:** `the header has Download CSV, New candidate and a More menu with Delete by email…`; `the status filter is a menu button and filters rows` (choose "Invited" → only invited rows; button reads "Status: Invited"); `copy invitation link copies the link and says so` (one live invitation → clipboard gets the URL, status "Invitation link copied"); `with two live invitations the copy button asks which project`; `no copy button for not invited, expired or submitted-only candidates`; `the row menu has Invite to another project, Resend invitation, Edit and Delete`; `not invited candidates show an Invite button`; `Download CSV exports the visible rows` (search + filter applied; checks the Blob text); `candidatesCsv guards typed text` (`=cmd` name → `'=cmd`); `there is no Import CSV`. API: remove the import tests; `POST /api/candidates/import` → 404.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement per the spec and mockup: page header, toolbar row (search with `search` icon, status `MenuButton` variant pill with counts, usage text + bar on the right), table in a card (avatar initials, name/email, status pill classes per status, project chips, extra time, actions). Per-invitation Cancel and Allow retake move into the row menu as "Cancel {project}" / "Allow retake for {project}" where they apply today (keep the existing confirm dialogs and copy). Remove import end to end.
- [ ] **Step 4:** `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm e2e` (update the journey's selectors if the invite flow changed) PASS.
- [ ] **Step 5: Commit** `feat(web): redesigned candidates page with copy link and CSV download`.
