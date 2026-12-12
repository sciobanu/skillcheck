# Mantine design system migration – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every page of the web app from hand-written `tokens.css` components to Mantine 9 with one Vettora theme, page group by page group, each group deployed on its own.

**Architecture:** React is upgraded to 19.2 first. A root `MantineProvider` (theme in `theme/mantine.ts`, colour scheme `auto`) wraps the app; Mantine CSS sits in `@layer mantine` above `tokens.css` in `@layer legacy`, so old and new pages coexist. Wherever `useBrand` runs today (app shell, candidate routes) a nested provider sets the primary colour built from the company brand. Shared parts keep their current props API, so callers change only when their page is migrated.

**Tech Stack:** React 19.2, Mantine 9.9 (core, hooks, dates + dayjs, notifications, dropzone, schedule), postcss-preset-mantine, @fontsource-variable/inter, Vite 8, Vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-12-mantine-design-system-design.md`
**Target look and per-page notes:** `docs/design/2026-12-12-mantine-canvas/` (copy of the Claude Design canvas "Vettora – new design system (Mantine)"): `Components.dc.html` (theme), one board per page, and one `Impl<Category>.dc.html` per category with the source files, the part-by-part mapping and the tests to update. Open a board in a browser to see it; the notes boards are the per-task requirements together with this plan.

## Global Constraints

- Mantine packages pinned to one 9.x version; React and React DOM `^19.2.0`.
- Texts stay word for word, except the owner decisions in the spec ("Now" → "Anytime"; calendar invite checkbox). Every other change drawn on the canvas as a proposal ships only after the owner's yes.
- Colour scheme follows the device (`defaultColorScheme="auto"`); every migrated page is checked in light and dark.
- Primary colour = the company brand everywhere, as today (`BrandScope`); default brand `vettora` (shade 6 `#4430f4`) only if the owner confirms, else keep `#0b57d0`; `primaryShade: { light: 6, dark: 4 }`, darker when white-text contrast needs it.
- Radius xs 4 · sm 8 · md 12 · lg 16 · xl 32, `defaultRadius: "md"`; buttons and badges pill; Paper `lg`; inputs size md (42 px); dimmed text gray.7 `#495057`.
- Vettora logo on every page; candidate pages show it only in "Powered by Vettora"; the company-logo slot shows only the company's logo or nothing.
- Text contrast ≥ 4.5:1 in both schemes; labels on every control; touch targets ≥ 44 px on candidate pages.
- Candidate bundle (the `take` route chunk + shared) grows by at most 60 kB gzip versus `main` before Task 1.
- Tests query by role, label or text; a test that needs a hook uses `data-testid`, never a Mantine class.
- After each task: `pnpm -s typecheck`, web, engine and API tests, `pnpm -s e2e` and `pnpm -s build` all green; then commit, push and deploy (the owner tests on production).
- Commits: `git -c user.name=sciobanu -c user.email=5318270+sciobanu@users.noreply.github.com commit`; leak-scan staged additions before every push; never force-push.

## Review Focus

1. A company brand colour too light for white button text (e.g. `#ffd43b`) – buttons everywhere must stay readable: Task 2 pins it.
2. A candidate answering with the keys 1–9 and moving with Tab after answers become Radio cards – must work exactly as today: Task 5 pins it.
3. A dialog opened while work runs (`dismissible={false}`) – Escape and the overlay must not close it: Task 3 pins it.
4. A phone 360 px wide on the test page – no horizontal scroll, navigator wraps: Task 5 pins it.
5. Dark scheme status badges and dimmed text – contrast ≥ 4.5:1: Task 1 pins it with a theme contrast test.

---

### Task 0: React 19.2

**Files:**
- Modify: `apps/web/package.json` (react, react-dom, @types/react, @types/react-dom → 19.2 line)
- Modify: any file the type check flags (expected: `JSX` namespace imports, `useRef` without an initial value, `forwardRef` still fine)

- [ ] **Step 1:** Upgrade the four packages; `pnpm install`.
- [ ] **Step 2:** Run typecheck, web tests, e2e. Expected failures only from React 19 typing changes; fix them without behaviour changes.
- [ ] **Step 3:** Build, commit `chore: React 19.2`, push, deploy, check `/api/health` and a candidate link.

### Task 1: Foundation – packages, theme, providers, CSS layers, font, test helpers

**Files:**
- Modify: `apps/web/package.json` (Mantine core, hooks, dates, dayjs, notifications, dropzone, schedule; postcss-preset-mantine, postcss-simple-vars; @fontsource-variable/inter)
- Create: `apps/web/postcss.config.cjs` (preset-mantine + simple-vars with Mantine breakpoints)
- Create: `apps/web/src/theme/mantine.ts`
- Create: `apps/web/src/theme/layers.css` (`@layer legacy, mantine;` then the Mantine layered imports)
- Modify: `apps/web/src/main.tsx` (import `layers.css` first, then `tokens.css` via `@import url(...) layer(legacy)` or the file wrapped in `@layer legacy { }`; Inter font; `MantineProvider theme={theme} defaultColorScheme="auto"`)
- Modify: `apps/web/index.html` (`ColorSchemeScript` equivalent: inline `data-mantine-color-scheme` set from `prefers-color-scheme` before paint)
- Modify: `apps/web/test/setup.ts` (stubs for `window.matchMedia` and `ResizeObserver`)
- Create: `apps/web/test/render.tsx` (`renderWithTheme(ui, options?)`)
- Test: `apps/web/test/theme.test.ts`

**Interfaces:**
- Produces: `export const theme: MantineThemeOverride` and `export const vettora: MantineColorsTuple` from `theme/mantine.ts`; `renderWithTheme(ui: ReactElement, options?: RenderOptions): RenderResult` from `test/render.tsx`.

- [ ] **Step 1: Write the failing test** `theme.test.ts`:
```ts
expect(theme.primaryColor).toBe("vettora");
expect(vettora[6]).toBe("#4430f4");
expect(theme.defaultRadius).toBe("md");
expect(theme.radius).toEqual({ xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "32px" });
expect(contrast("#ffffff", vettora[6])).toBeGreaterThanOrEqual(4.5);
expect(contrast("#495057", "#ffffff")).toBeGreaterThanOrEqual(4.5);          // dimmed on light
expect(contrast(vettora[4], "#1a1b1e")).toBeGreaterThanOrEqual(4.5);          // primary text on dark body
```
(`contrast(a, b)` = WCAG ratio; put it in `theme/contrast.ts`, reused by Task 2.) The root `primaryColor` is the default brand, seen only where no `BrandScope` applies (sign-in, platform, an organization without a colour). If the owner keeps today's blue default, `vettora` becomes `brandTuple("#0b57d0")` in Task 2 and these assertions follow it.
- [ ] **Step 2:** Run `pnpm -s --dir apps/web exec vitest run test/theme.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `theme/mantine.ts` with the Global Constraints values: Inter Variable font family, headings 600–700, `primaryShade {light: 6, dark: 4}`, `colors.vettora` = `#f5f3ff #eeebff #d9d3ff #b9adff #9585fb #6f5cf7 #4430f4 #3624d6 #2b1cae #21168a`, component defaults (Button radius xl size md; TextInput, Select, PasswordInput, DateTimePicker size md; Paper withBorder radius lg; Modal centered radius lg; Badge variant light radius xl; Table verticalSpacing sm highlightOnHover), `other.dimmed = "#495057"` used through `--mantine-color-dimmed` override in `cssVariablesResolver`.
- [ ] **Step 4:** Wire providers, layers, font and test helpers; run theme test → PASS; run all web tests and e2e → PASS with no visual change except the font (screenshot `test-results/start-*.png` compared by eye).
- [ ] **Step 5:** Commit `feat(web): Mantine foundation – theme, providers, CSS layers`, push, deploy.

### Task 2: Company brand as Mantine primary

**Files:**
- Modify: `apps/web/src/theme/palette.ts` (add `brandTuple`)
- Create: `apps/web/src/theme/BrandScope.tsx`
- Test: `apps/web/test/palette.test.ts` (extend)

**Interfaces:**
- Produces: `brandTuple(hex: string): MantineColorsTuple` (10 shades light→dark from the existing OKLCH ramp; `""` → `DEFAULT_BRAND`); `<BrandScope brand={hex}>{children}</BrandScope>` – nested `MantineProvider` inheriting the root theme with `colors.brand = brandTuple(hex)`, `primaryColor: "brand"`, `primaryShade` = the lightest shade whose white-text contrast ≥ 4.5 (at least 6); still calls `useBrand(hex)` for legacy `--pr/--hero*` variables.

- [ ] **Step 1: Write the failing tests:**
```ts
expect(brandTuple("#0b57d0")).toHaveLength(10);
expect(brandTuple("")).toEqual(brandTuple("#0b57d0"));
for (const hex of ["#0b57d0", "#ffd43b", "#a5d8ff", "#212529"]) {
  const t = brandTuple(hex); const s = readableShade(t);
  expect(contrast("#ffffff", t[s])).toBeGreaterThanOrEqual(4.5);
}
```
(`readableShade(t: MantineColorsTuple): number` exported from `palette.ts`.)
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(web): company brand as Mantine primary`. (No deploy needed: not used yet.)

### Task 3: Shared parts – Dialog, ConfirmDialog, MenuButton, Toast, folds

**Files:**
- Modify: `apps/web/src/ui/Dialog.tsx` (Mantine `Modal`; props unchanged: `open, title, onClose, children, lead, className, dismissible`)
- Modify: `apps/web/src/ui/ConfirmDialog.tsx` (Modal footer: default Cancel + filled confirm; `danger` → red, `go` → green)
- Modify: `apps/web/src/ui/MenuButton.tsx` (Mantine `Menu`; `MenuItem` union unchanged; variants pill/icon/profile; `checked` items → `role="menuitemradio"`)
- Modify: `apps/web/src/ui/Toast.tsx` (Mantine `Notification` look; component API, 6 s timer, hover/focus pause and the `role="status"` region unchanged)
- Modify: `apps/web/test/setup.ts` (drop the `<dialog>` stubs once no page uses `<dialog>`)
- Test: `apps/web/test/MenuButton.test.tsx`, `apps/web/test/Toast.test.tsx`, new `apps/web/test/Dialog.test.tsx`

**Interfaces:**
- Consumes: `renderWithTheme` (Task 1). Produces: same exports and props as today.

- [ ] **Step 1:** Change the tests that check classes (`toHaveClass("toast", "on")` in Toast and CandidatesPage tests) to visible text and `role="status"` content; add `Dialog.test.tsx`:
```tsx
it("keeps the dialog open on Escape while work runs", async () => {
  renderWithTheme(<Dialog open title="Upload" onClose={onClose} dismissible={false}>x</Dialog>);
  await user.keyboard("{Escape}");
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog", { name: "Upload" })).toBeVisible();
});
```
Also: Escape with `dismissible` default calls `onClose` once; focus returns to the opener.
- [ ] **Step 2:** Run against the old components → the rewritten Toast assertions PASS, the new Dialog tests PASS for Escape and FAIL only where Mantine-specific (none expected). **Step 3:** Swap the four components. **Step 4:** All web tests and e2e → PASS (pages using these parts now show Mantine dialogs and menus).
- [ ] **Step 5:** Commit `feat(web): Mantine dialogs, menus and notifications`, push, deploy.

### Task 4: App shell (rail, top bar, profile menu)

**Files:** `apps/web/src/shell/AppShell.tsx` (wrap in `<BrandScope brand={current?.brandColor}>` where `useBrand` runs today; Mantine `AppShell`, rail 88 px, items Projects · Candidates · Members · Settings, Platform items for platform admins, top bar with company-logo slot and profile `MenuButton variant="profile"`); confirm-email screen inside it (`ConfirmEmail`) per `ImplAuth`.
**Tests:** `apps/web/test/AppShell.test.tsx` (keep: rail links by name, `aria-current` on the active item, one separator in the profile menu, the 2FA reminder banner).

- [ ] **Step 1:** Make the shell tests query by role/name only; run → PASS on old markup.
- [ ] **Step 2:** Rebuild the shell per `Main`/`Dashboard` boards and `ImplOrganization` (shell section). **Step 3:** All tests, e2e → PASS; check light/dark and 820 px (narrow confirm-email board).
- [ ] **Step 4:** Commit `feat(web): Mantine app shell`, push, deploy.

### Task 5: Candidate pages

**Files and mapping:** `ImplCandidate.dc.html` (Intro, Waiting, Hero, TestPage, submit lock, thank-you, link states, legal, PreviewPage). All candidate routes render inside `<BrandScope brand={take.data?.brandColor}>`.
**Tests:** `TakePage.test.tsx`, `TestPage.test.tsx`, `Hero.test.tsx`, `Figure.test.tsx`, `PreviewPage.test.tsx`, `legal.test.tsx`; e2e `journey.spec.ts`, `figures.spec.ts`.

- [ ] **Step 1:** Replace class-based queries listed in `ImplCandidate` (`.ans`, `.flg`, `.busy-under`, `.hero .brandmark`, `.lcard`, `footer.powered`) with roles, labels or `data-testid` (`powered-by`, `company-logo`); run → PASS on old markup.
- [ ] **Step 2: Add the pinning tests** in `TestPage.test.tsx`:
```tsx
it("answers with number keys after the move to Radio cards", async () => {
  // focus question 1, press "2": option 2 checked, focus stays in the question
});
it("has no horizontal scroll at 360 px", () => { /* e2e: journey at viewport 360×740, document.scrollingElement.scrollWidth <= 360 */ });
```
(the 360 px check goes in `journey.spec.ts` as its own test.)
- [ ] **Step 3:** Migrate the pages per the boards; keep `.fig-*` figure markup. **Step 4:** All tests, e2e → PASS; bundle check: `pnpm -s build` and compare the take chunk gzip size with `main` (≤ +60 kB). Check a light brand colour (`#ffd43b`) on a test project.
- [ ] **Step 5:** Commit `feat(web): candidate pages on Mantine`, push, deploy.

### Task 6: Sign-in & account

**Files and mapping:** `ImplAuth.dc.html` (SignIn, SignUp, AuthCard, ChooseWorkspace, Verify, ResetRequest, ResetConfirm, Join).
**Tests:** `AuthCard.test.tsx`, `SignIn.test.tsx`, `SignUp.test.tsx` (line ~100 finds the invite note by `className === "invite-note"` → change to text), `ChooseWorkspace.test.tsx`, `Verify.test.tsx`; e2e `auth.spec.ts`.

- [ ] **Step 1:** Class queries → roles/text; run → PASS. **Step 2:** Migrate. **Step 3:** All tests, e2e → PASS; light/dark.
- [ ] **Step 4:** Commit `feat(web): sign-in pages on Mantine`, push, deploy.

### Task 7: Two-factor

**Files and mapping:** `ImplTwoFactor.dc.html` (`pages/twofactor/*`, `settings/SecurityCard.tsx`). Six-box `PinInput` only for app codes; fields that accept backup codes stay one text field.
**Tests:** `TwoFactor.test.tsx`, e2e `two-factor.spec.ts` (code typed into the first box; require control found as `role="switch"`; secret key via `data-testid="secret-key"` instead of `.key2fa`).

- [ ] **Step 1:** Update the queries; add `data-testid="secret-key"` to today's markup; run → PASS. **Step 2:** Migrate. **Step 3:** All tests, e2e → PASS. **Step 4:** Commit `feat(web): two-factor on Mantine`, push, deploy.

### Task 8: Projects

**Files and mapping:** `ImplProjects.dc.html` (`pages/projects/*` except candidates parts): Projects list and cards, NewProjectDialog, ProjectPage header per state and Tabs, Assessment tab with `Dropzone`, upload check, AI guide.
**Tests:** `ProjectsPage.test.tsx`, `AllProjects.test.tsx` (`.pager-b > .pg`, `closest("details")`), `ProjectPage.test.tsx` (`.uc-step.*`, `input[type=file]` – Dropzone keeps a file input; query it by its label), e2e `project-states.spec.ts` (`.ph .st`), `assessment-guide.spec.ts` (`#aiguide`, `#upload-assessment` – keep these ids).

- [ ] **Step 1:** Queries → roles/labels/`data-testid` (`project-state`, `upload-step`); run → PASS. **Step 2:** Migrate. **Step 3:** All tests, e2e → PASS. **Step 4:** Commit `feat(web): projects on Mantine`, push, deploy.

### Task 9: Candidates & invitations (+ "Anytime")

**Files and mapping:** `ImplCandidates.dc.html` (`pages/candidates/*`, `projects/ProjectCandidates.tsx`, `InviteToProjectDialog.tsx`, `ChangeStartDialog.tsx`, `candidates/StartOptions.tsx`): Table, status Badges, green Start buttons, invite Modal with `Select searchable` coordinator, start `Radio.Card`s, `DateTimePicker`, `DatePickerInput` expiry.
**Tests:** `CandidatesPage.test.tsx` (`st s-*`), `ProjectCandidates.test.tsx`; e2e `journey.spec.ts` (`.st`, `.card`), `members.spec.ts`.

- [ ] **Step 1:** Queries → roles and `data-testid="status"`; run → PASS.
- [ ] **Step 2:** Test for the rename: `expect(screen.getByRole("radio", { name: /Anytime/ })).toBeInTheDocument()` → FAIL; rename "Now" → "Anytime" in `StartOptions.tsx` → PASS.
- [ ] **Step 3:** Migrate; the date pickers keep the rules (start ≥ 5 min ahead, expiry not before the start, 14-day default). **Step 4:** All tests, e2e → PASS. **Step 5:** Commit `feat(web): candidates and invitations on Mantine`, push, deploy.

Not in this task: the month calendar on the Candidates tab (a proposal; only after the owner says yes, as its own task with `@mantine/schedule`).

### Task 9b: Calendar invite with the invitation email (feature)

**Files:**
- Modify: `apps/api/src/candidates/routes.ts` (`startChoice`: `calendarInvite?: boolean`, only with `mode: "at"`)
- Modify: `apps/api/src/candidates/invitations.ts` (pass it to the mailer)
- Modify: `apps/api/src/email/mailer.ts` and `apps/api/src/email/templates.ts` (`icalEvent` with `METHOD:REQUEST`, `DTSTART` = opensAt in UTC, 30-minute event, `SUMMARY` = project name, `UID` = `invitation-<id>@vettora.app`)
- Modify: `apps/web/src/pages/candidates/StartOptions.tsx` (checkbox "Attach calendar invite to email", ticked by default, shown only for "At a set time")
- Test: `apps/api/test/invitation-start.test.ts`, web `ProjectCandidates.test.tsx`

- [ ] **Step 1:** API test: inviting with `{mode:"at", at, calendarInvite:true}` gives a sent mail with an `icalEvent` whose content contains `DTSTART:<UTC>` and `SUMMARY:<project>`; `calendarInvite:false` → no `icalEvent`; `mode:"manual"` with `calendarInvite:true` → 400. Run → FAIL.
- [ ] **Step 2:** Implement → PASS. **Step 3:** Web test: the checkbox appears only after choosing "At a set time" and is ticked; the request body has `calendarInvite: true`. Implement → PASS.
- [ ] **Step 4:** Commit `feat: calendar invite with set-time invitations`, push, deploy. (Open, owner: send an updated event on Change start?)

### Task 10: Evaluations

**Files and mapping:** `ImplEvaluations.dc.html` (`pages/evaluations/*`, charts, timeline, decision control).
**Tests:** `EvaluationPage.test.tsx` (`.stat`, `details/summary`, `.card`, `.evlist`, `.tl-names`), `EvaluationCharts.test.tsx` (`.ch-fill`, `.tl-seg`, `.tl-closed` – chart internals may keep these classes), `EvaluationsTab.test.tsx`.

- [ ] **Step 1:** Page-level queries → roles/`data-testid`; chart classes stay. Run → PASS. **Step 2:** Migrate; the PDF colours stay as they are. **Step 3:** All tests, e2e → PASS. **Step 4:** Commit `feat(web): evaluations on Mantine`, push, deploy.

### Task 11: Organization

**Files and mapping:** `ImplOrganization.dc.html` (dashboard, members, invite member, settings – brand `ColorInput` with swatches, Security and Danger area as `Accordion`).
**Tests:** `DashboardPage.test.tsx`, `MembersPage.test.tsx`, `SettingsPage.test.tsx`; e2e `members.spec.ts`.

- [ ] **Step 1:** Queries → roles; run → PASS. **Step 2:** Migrate; the brand preview keeps showing the company colour. **Step 3:** All tests, e2e → PASS. **Step 4:** Commit `feat(web): organization pages on Mantine`, push, deploy.

### Task 12: Platform admin

**Files and mapping:** `ImplPlatform.dc.html` (`pages/platform/*`).
**Tests:** `PlatformPage.test.tsx`, `PlatformUnlock.test.tsx`.

- [ ] **Step 1–4:** as Task 11. Commit `feat(web): platform pages on Mantine`, push, deploy.

### Task 13: Clean-up

**Files:** `apps/web/src/theme/tokens.css`, `apps/web/src/main.tsx`, `apps/web/src/theme/palette.ts`.

- [ ] **Step 1:** List the `tokens.css` selectors no `.tsx` uses (script: every class in the CSS, grep in `src/`); delete them. Keep figure (`.fig-*`), chart and timeline rules next to their components.
- [ ] **Step 2:** Remove the legacy layer when empty; remove `applyBrand/useBrand` if `BrandScope` no longer needs the legacy variables.
- [ ] **Step 3:** All tests, e2e, build → PASS; light/dark sweep of every page.
- [ ] **Step 4:** Commit `chore(web): remove the old stylesheet`, push, deploy.
- [ ] **Optional:** email templates – colours and button radius only (`ImplPlatform`, email section), own commit.
