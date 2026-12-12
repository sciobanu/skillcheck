# Mantine design system migration – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task (the execution method is already chosen). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every page of the Vettora web app from the hand-written `tokens.css` components to Mantine 9 with one theme, category by category, each task leaving the app working and all tests green; add the Candidates-tab month calendar and the calendar invite (.ics).

**Architecture:** React goes to 19.2+ first. A root `MantineProvider` (theme in `apps/web/src/theme/mantine.ts`, colour scheme `auto`) wraps the app; Mantine CSS sits in `@layer mantine` above `tokens.css` in `@layer legacy`, so old and new pages coexist. Wherever `useBrand` runs today (app shell, `TakePage`, `TestPage`, `PreviewPage`) a nested provider `BrandScope` makes the company colour the Mantine primary. Shared parts (`Dialog`, `ConfirmDialog`, `MenuButton`, `Toast`) keep their props, so callers change only when their page is migrated. Every task deletes the `tokens.css` rules it orphaned; the last task removes the rest.

**Tech Stack:** React ^19.2 (19.3.1 is current and satisfies Mantine's peer `^19.2.0`), Mantine 9.9.1 (`core`, `hooks`, `dates` + `dayjs`, `dropzone`, `schedule` – all pinned to the same exact version), `postcss-preset-mantine` 1.18, `postcss-simple-vars` 7, `@fontsource-variable/inter` 5, Lucide icons (kept), Vite 8, Vitest 5 + Testing Library 16 (supports React 19), Playwright, nodemailer 10 (`icalEvent`).

**Spec:** `docs/superpowers/specs/2026-12-12-mantine-design-system-design.md` (binding, incl. "Owner answers" and "Design rulings after the fidelity pass").
**Visual source of truth:** `docs/design/2026-12-12-mantine-canvas/` (68 boards, plain HTML; read with `grep`/`sed` or open in a browser). Each task names its notes board (`Impl*.dc.html`): its part-by-part table "Today → Mantine" is that task's requirement list. Where a notes board and this plan disagree, this plan wins; where the notes and the code disagree about existing behaviour, the code wins; where anything disagrees with the spec's decisions, the spec wins.

## Global Constraints

- **Public repo:** no secrets, cloud project ids, real email addresses or internal host names in code, tests, fixtures or commit messages. Test data uses `*.example` addresses.
- **Commits:** one commit per task with the message given in the task (`feat(web): …`, `chore: …`; no ticket ids). The implementer runs plain `git add` + `git commit -m`; the commit identity, pushing and deploying are handled by the controller – do not set `user.name`/`user.email`, do not push.
- **Never edit the legal/privacy texts:** `apps/web/src/legal/*.tsx` (and `legal.css`) are shared with the static marketing site, which has no MantineProvider. They are not touched by any task. The default privacy notice text in `apps/api/src/attempts/service.ts` is not touched either.
- **Not touched:** `apps/web/src/site`, `apps/web/src/pages/landing`, `vite.site.config.ts`, `ui/Figure.tsx` drawing code, `pages/evaluations/pdf.ts` drawing code, email templates (their restyle is optional and out of this plan).
- **Logos:** candidate pages show the Vettora logo only in the "Powered by Vettora" footer. The company-logo slot (shell top bar, hero, link-state card) shows only the company's logo (or the company name as text, as today) – never a Vettora image.
- **Texts stay exactly as today**, except: start option "Now" → "Anytime" (hint unchanged); invite button "Invite N" (N ≥ 1); the invite dialog's candidate picker and folded "Add a new candidate"; the field label "Date and time" (one picker replaces "Date" + "Time"); the calendar; the checkbox "Attach calendar invite to email".
- **Fidelity rulings (spec):** tabs text only; dialogs have no close X (`withCloseButton={false}`; Cancel/Escape as today; a click outside never closes, as the native `<dialog>` today); 2FA app code stays one text field (no `PinInput`); password fields have no show/hide eye (`TextInput type="password"`, not `PasswordInput`); Security card stays folded; All users stays a section of the Platform page; referral block, usage ring keep today's look; Archived badge grey outline; decision = `SegmentedControl` with coloured labels; timeline keeps its fixed colours; loading = Mantine `Loader` / `Button loading` (with the same text for screen readers).
- **Theme values:** default brand Vettora violet `#4430f4` (tuple `#f5f3ff #eeebff #d9d3ff #b9adff #9585fb #6f5cf7 #4430f4 #3624d6 #2b1cae #21168a`); `primaryShade { light: 6, dark: 4 }`; radius xs 4 · sm 8 · md 12 · lg 16 · xl 32, `defaultRadius: "md"`; buttons and badges pill (`radius="xl"`); Paper `lg` with border; inputs size md (42 px); dimmed text gray.7 `#495057`; font Inter Variable (self-hosted); `defaultColorScheme="auto"`, no toggle.
- **Status colours (light Badge, always with text or icon):** Not started / Not invited gray · Scheduled / Waiting for start yellow · Invited / In progress blue · Submitted / To review grape · Expired / Rejected / Reject red · Advanced / Advance green · On hold / Hold orange. Project states: Draft gray · Ready blue · Active green · Suspended yellow · Deleted red · Archived gray outline.
- **Primary colour = company brand** on every workspace and candidate page; components use the theme primary (never hard-code `violet`/`vettora` for primary parts; `vettora` is only for Vettora-owned pages, which have no `BrandScope`).
- **Accessibility:** text contrast ≥ 4.5:1 in light and dark; a label on every control; touch targets ≥ 44 px on candidate pages; existing keyboard behaviour (answers with keys 1–9, focus order), live regions and the locked submit overlay stay.
- **Candidate bundle:** may grow by at most 60 kB gzip against the baseline recorded in Task 0 (`node scripts/candidate-bundle.mjs --check`).
- **Tests:** query by role, label, text or `data-testid`; never by a Mantine class. Class-based assertions are rewritten in the task that changes that markup (each task says how). Exceptions that keep their class names because their markup is not migrated: `.fig-*` (figures), `.ch-fill`, `.tl-seg`, `.tl-closed`, `.tl-names`, `.evlist`, `.ev-inc` (charts and timeline), `html.lg`.
- **Custom CSS that survives** (hero gradient, auth brand panel, timeline, charts, figures, countdown tiles) moves, in the task that migrates its component, from `tokens.css` to a plain `.css` file next to the component, rewritten to Mantine variables (`var(--mantine-color-…)`, `light-dark()` from the PostCSS preset) plus the brand variables `--hero1 --hero2 --ter --terc --onterc --viz-1…8 --tl-*`. No hex colours in components except the fixed timeline/Vettora-gradient colours.
- **After every task – "the Gate"** (all must pass before the commit):
  ```bash
  PATH=$HOME/.local/bin:$PATH pnpm -s typecheck
  pnpm -s --dir apps/web exec vitest run
  PATH=$HOME/.local/bin:$PATH pnpm --dir apps/api exec vitest run
  PATH=$HOME/.local/bin:$PATH timeout 400 pnpm -s e2e
  pnpm -s build
  ```
  From Task 1 on also `node scripts/candidate-bundle.mjs --check`. Then the orphan check: for every class the task stopped using, `grep -rn "<class>" apps/web/src --include=*.tsx` is empty and its rules are deleted from `tokens.css`.

## Review Focus

1. **A brand colour that is very light, white, black or grey** (`#ffd43b`, `#ffffff`, `#000000`, `#888888`): filled buttons, selected answers and focus rings must stay readable in light and dark. Pinned in Task 2.
2. **A project or company name with commas, semicolons, quotes, line breaks, non-ASCII or 200+ characters in the calendar invite**, sent through SMTP *and* through the Microsoft Graph mailer: the event must still parse and show the right UTC start. Pinned in Task 17.
3. **A candidate on a 360 px phone using the keyboard:** keys 1–9 answer, Tab order is unchanged, no sideways scroll, the submit overlay blocks input (`inert`) after the React 19 upgrade. Pinned in Tasks 0 and 8.
4. **Dates around midnight and a daylight-saving change, in a browser whose time zone is not UTC:** calendar events fall on the user's local day; the set-time picker keeps the "at least 5 minutes from now" and "expiry not before the start" rules. Pinned in Tasks 14 and 16.
5. **A dialog open while work runs** (`dismissible={false}`: upload check, submitting) – Escape and a click outside must not close it, and focus returns to the opener afterwards. Pinned in Task 3.

---

## File map (new files)

| File | Responsibility | Task |
|---|---|---|
| `scripts/candidate-bundle.mjs` | gzip size of what a candidate link downloads; `--check` against the baseline | 0, 1 |
| `apps/web/postcss.config.cjs` | Mantine PostCSS preset + breakpoints | 1 |
| `apps/web/src/theme/mantine.ts`, `contrast.ts`, `layers.css` | theme, WCAG contrast helper, layer order + imports | 1 |
| `apps/web/test/render.tsx` | `renderWithTheme`, `chooseOption` | 1 |
| `apps/web/src/theme/BrandScope.tsx` | company colour as Mantine primary | 2 |
| `apps/web/src/ui/Fold.tsx`, `StatusBadge.tsx`, `EmptyState.tsx` | shared building blocks | 5 |
| `apps/web/src/ui/Pager.tsx` | rows-per-page + pagination | 11 |
| `apps/web/src/pages/projects/ProjectStateBadge.tsx` | project state badge | 11 |
| `apps/web/src/pages/projects/calendarEvents.ts`, `CandidatesCalendar.tsx` | calendar data and UI | 16 |
| `apps/api/src/email/ics.ts` | builds the .ics text | 17 |
| `apps/e2e/playwright.visual.config.ts`, `apps/e2e/visual/shots.spec.ts` | screenshots for the visual check | 26 |

---

### Task 0: React 19 upgrade and bundle baseline

**Files:**
- Create: `scripts/candidate-bundle.mjs`, `scripts/candidate-bundle.baseline.json`
- Modify: `apps/web/vite.config.ts` (`build: { manifest: true }`), `apps/web/package.json` (`react`, `react-dom` `^19.2.0`; `@types/react`, `@types/react-dom` `^19.2.0`), `pnpm-lock.yaml`
- Modify: `apps/web/src/pages/take/TestPage.tsx:194-195` (`inert`), any file the type check flags
- Test: `apps/web/test/TestPage.test.tsx:245-262` (existing `inert` assertions)

**Interfaces:**
- Produces: `node scripts/candidate-bundle.mjs` prints `candidate bundle: <n> kB gzip`; `--write-baseline` stores `{ "gzipBytes": n }` in `scripts/candidate-bundle.baseline.json`; `--check` exits 1 when the current size exceeds baseline + 61 440 bytes. Size = gzip of every `.js` and `.css` file reachable through **static** imports from the `index.html` entry plus the dynamic-import entries whose `src` is `src/pages/TakePage.tsx` or `src/pages/take/TestPage.tsx`, read from `apps/web/dist/.vite/manifest.json` (font files not counted).

- [ ] **Step 1:** Before any dependency change: add `manifest: true`, write the script, run `pnpm -s build && node scripts/candidate-bundle.mjs --write-baseline`. Today there is one bundle, so the baseline is the whole app.
- [ ] **Step 2:** Upgrade the four packages (`pnpm --dir apps/web add react@^19.2.0 react-dom@^19.2.0 && pnpm --dir apps/web add -D @types/react@^19.2.0 @types/react-dom@^19.2.0`). `@testing-library/react` 16.3 already accepts React 19 – no change.
- [ ] **Step 3:** Run `pnpm -s --dir apps/web exec vitest run test/TestPage.test.tsx`. Expected: the `inert` test at lines 245-262 FAILS (React 19 treats `inert=""` as false).
- [ ] **Step 4:** Replace the string spread with the boolean prop `inert={busy}` and delete the "React 18 has no inert prop" comment. Fix remaining typecheck errors without behaviour changes (expected kinds: `useRef()` without an initial value, the global `JSX` namespace → `React.JSX`, ref callback return values).
- [ ] **Step 5:** Run the Gate (without the bundle check). No visual change.
- [ ] **Step 6:** Commit `chore: React 19 and candidate bundle baseline`.

### Task 1: Foundation – packages, theme, providers, CSS layers, font, route splitting, test helpers

**Files:**
- Modify: `apps/web/package.json` (add exact `9.9.1`: `@mantine/core`, `@mantine/hooks`, `@mantine/dates`, `@mantine/dropzone`, `@mantine/schedule`; `dayjs`; `@fontsource-variable/inter`; dev: `postcss`, `postcss-preset-mantine`, `postcss-simple-vars`; remove `@fontsource/roboto`, keep `@fontsource/roboto-mono` for code)
- Create: `apps/web/postcss.config.cjs`, `apps/web/src/theme/mantine.ts`, `apps/web/src/theme/contrast.ts`, `apps/web/src/theme/layers.css`, `apps/web/test/render.tsx`, `apps/web/test/theme.test.ts`
- Modify: `apps/web/src/main.tsx`, `apps/web/index.html`, `apps/web/src/App.tsx`, `apps/web/test/setup.ts`, `apps/web/src/theme/tokens.css` (font family only), every `apps/web/test/*.test.tsx` that calls `render(` except `Landing.test.tsx`, `legal.test.tsx`, `Icon.test.tsx`, `Figure.test.tsx`

**Interfaces:**
- Produces (`theme/mantine.ts`): `export const vettora: MantineColorsTuple`; `export const theme: MantineThemeOverride` (`primaryColor: "brand"`, `colors: { brand: vettora, vettora }`); `export const cssVariablesResolver: CSSVariablesResolver`.
- Produces (`theme/contrast.ts`): `export function contrast(a: string, b: string): number` (WCAG ratio of two `#rrggbb` colours).
- Produces (`test/render.tsx`): `renderWithTheme(ui: ReactElement, options?: RenderOptions): RenderResult` (wraps in `MantineProvider theme={theme} env="test"`; `rerender` wraps too); `chooseOption(user: UserEvent, field: HTMLElement, option: string | RegExp): Promise<void>` (clicks a Mantine `Select`/`MultiSelect` input and then the `option` role with that name).
- `@mantine/notifications` is **not** installed: `ui/Toast` keeps its own API (spec, "Shared parts first") and uses the core `Notification` look in Task 4.

- [ ] **Step 1: Write the failing test** `apps/web/test/theme.test.ts`:
```ts
expect(theme.primaryColor).toBe("brand");
expect(theme.colors!.brand).toEqual(vettora);
expect(vettora).toEqual(["#f5f3ff","#eeebff","#d9d3ff","#b9adff","#9585fb","#6f5cf7","#4430f4","#3624d6","#2b1cae","#21168a"]);
expect(theme.primaryShade).toEqual({ light: 6, dark: 4 });
expect(theme.defaultRadius).toBe("md");
expect(theme.radius).toEqual({ xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "32px" });
expect(String(theme.fontFamily)).toMatch(/^"?Inter Variable/);
expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 0);
expect(contrast("#ffffff", vettora[6])).toBeGreaterThanOrEqual(4.5);   // white on the filled button
expect(contrast("#495057", "#ffffff")).toBeGreaterThanOrEqual(4.5);    // dimmed text, light
expect(contrast("#495057", "#f8f9fa")).toBeGreaterThanOrEqual(4.5);    // dimmed text on the page background
expect(contrast(vettora[4], "#242424")).toBeGreaterThanOrEqual(4.5);   // primary text on the dark body
```
- [ ] **Step 2:** Run `pnpm -s --dir apps/web exec vitest run test/theme.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `theme/mantine.ts` with the Global Constraints values plus: headings weight 700 (h1 `42px/1.15`, h2 `22px/1.3`), `autoContrast: true`, component defaults – `Button` radius xl size md; `Badge` variant light radius xl; `TextInput`, `Textarea`, `Select`, `MultiSelect`, `NumberInput`, `DateTimePicker`, `DatePickerInput` size md; `Paper` withBorder radius lg; `Modal` centered radius lg `withCloseButton: false` `closeOnClickOutside: false`; `Menu` radius md shadow md; `Table` verticalSpacing sm highlightOnHover; `Tabs` default (underline) variant. `cssVariablesResolver`: light `--mantine-color-dimmed: #495057`, `--mantine-color-body: #f8f9fa`; dark `--mantine-color-dimmed` = `dark.1`.
- [ ] **Step 4:** `postcss.config.cjs`: `postcss-preset-mantine` + `postcss-simple-vars` with Mantine's five breakpoint variables. `theme/layers.css`:
```css
@layer legacy, mantine;
@import "@mantine/core/styles.layer.css";
@import "@mantine/dates/styles.layer.css";
@import "./tokens.css" layer(legacy);
```
(`@mantine/dropzone` and `@mantine/schedule` layered styles are imported by the components that use them, Tasks 13 and 16, so candidate pages do not load them.) `main.tsx`: import `@fontsource-variable/inter` and `./theme/layers.css` (no direct `tokens.css` import), wrap the tree in `<MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto">`. `index.html`: an inline script before the module script that sets `document.documentElement.dataset.mantineColorScheme` to `"dark"` or `"light"` from `matchMedia("(prefers-color-scheme: dark)")` (what `ColorSchemeScript` renders for `auto`). In `tokens.css` replace `Roboto,` with `"Inter Variable",` in the `body`, `h1`, `h2`, `h3` font rules (Roboto Mono rules stay).
- [ ] **Step 5: Route splitting** in `App.tsx`: make **every** route element `React.lazy` (named exports via `.then((m) => ({ default: m.X }))`), one `<Suspense fallback={<Loader />}>` (centred, with visually hidden "Loading…") around `<Routes>`. This keeps dates, dropzone and schedule out of the candidate chunks.
- [ ] **Step 6: Test helpers.** `test/setup.ts`: add stubs for `window.matchMedia` (returns `matches: false`, no-op listeners) and `globalThis.ResizeObserver` (no-op class); keep the `<dialog>` stubs. In every listed test file replace `render` from Testing Library with `renderWithTheme` (same arguments; keep other imports). Tests that render `<App />` routes must `await` the lazy route (they already use `findBy…`; change `getBy…` immediately after render to `findBy…` where needed).
- [ ] **Step 7:** Run the theme test → PASS. Run the Gate incl. `node scripts/candidate-bundle.mjs --check`. Expected visual change: Inter instead of Roboto and the page background `#f8f9fa`; nothing else. If a legacy page looks broken because a Mantine global rule now wins (body font size/line height), fix it in `cssVariablesResolver`/theme, not by raising legacy specificity.
- [ ] **Step 8:** Commit `feat(web): Mantine foundation – theme, providers, CSS layers, Inter`.

### Task 2: Company brand as the Mantine primary

**Files:**
- Modify: `apps/web/src/theme/palette.ts` (`DEFAULT_BRAND = "#4430f4"`, add `brandTuple`, `readableShade`)
- Create: `apps/web/src/theme/BrandScope.tsx`, `apps/web/test/BrandScope.test.tsx`
- Modify: `apps/web/src/shell/AppShell.tsx:144`, `apps/web/src/pages/TakePage.tsx:17`, `apps/web/src/pages/take/TestPage.tsx:41`, `apps/web/src/pages/projects/PreviewPage.tsx:31`
- Test: `apps/web/test/palette.test.ts` (extend), `apps/web/test/AppShell.test.tsx:300` ("applies the workspace brand colour…"), `apps/web/test/pdf.test.ts`, `apps/web/test/SettingsPage.test.tsx:119-124` (re-run; update only literal default-blue expectations)

**Interfaces:**
- Consumes: `theme`, `vettora` (Task 1), `contrast`.
- Produces: `brandTuple(hex: string): MantineColorsTuple` – `""` or `DEFAULT_BRAND` returns exactly `vettora`; any other hex returns 10 shades, light → dark, at the brand's OKLCH hue, with `tuple[6] === palette(hex).pr[0]` (today's primary) and `tuple[4]` readable as text on the dark body. `readableShade(t: MantineColorsTuple): number` – the lowest index ≥ 6 whose white-text contrast is ≥ 4.5 (9 if none). `<BrandScope brand={hex | undefined}>{children}</BrandScope>` – nested `MantineProvider` (default `:root` variables selector, so modals and menus in portals get the brand too) with `theme = mergeThemeOverrides(theme, { colors: { brand: brandTuple(hex) }, primaryShade: { light: readableShade(t), dark: 4 } })`; it also calls `useBrand(hex)` so the legacy variables and `--hero1/--hero2/--ter*` keep working.

- [ ] **Step 1: Write the failing tests.** `palette.test.ts`:
```ts
expect(DEFAULT_BRAND).toBe("#4430f4");
expect(brandTuple("")).toEqual(vettora);
expect(brandTuple("#4430f4")).toEqual(vettora);
for (const hex of ["#0b57d0", "#ffd43b", "#a5d8ff", "#ffffff", "#000000", "#888888", "#e03131"]) {
  const t = brandTuple(hex);
  expect(t).toHaveLength(10);
  expect(t[6]).toBe(palette(hex).pr[0]);
  expect(contrast("#ffffff", t[readableShade(t)])).toBeGreaterThanOrEqual(4.5);   // Review Focus 1
  expect(contrast(t[4], "#242424")).toBeGreaterThanOrEqual(4.5);
  for (let i = 1; i < 10; i++) expect(contrast("#ffffff", t[i])).toBeGreaterThanOrEqual(contrast("#ffffff", t[i - 1]));
}
```
`BrandScope.test.tsx`: a probe using `useMantineTheme()` inside `<BrandScope brand="#0b57d0">` reads `colors.brand` equal to `brandTuple("#0b57d0")` and `primaryColor === "brand"`; with `brand={undefined}` it reads `vettora`; after render `document.getElementById("brandcss")!.textContent` contains `--hero1`; changing the prop updates both.
- [ ] **Step 2:** Run both files → FAIL.
- [ ] **Step 3:** Implement. In the four call sites replace `useBrand(x)` with wrapping the returned tree in `<BrandScope brand={x}>` (in `AppShell` around every return branch that renders the shell or the confirm-email / 2FA screens; in `TestPage` where `ServerTest` calls it). `main.tsx` keeps `applyBrand(DEFAULT_BRAND)`.
- [ ] **Step 4:** Run the two files → PASS; run the Gate. Expected visual change: organizations without a colour, sign-in and platform pages turn from blue to violet (legacy `--pr` now derives from `#4430f4`); PDFs for those organizations too.
- [ ] **Step 5:** Commit `feat(web): company brand as Mantine primary, violet default`.

### Task 3: Shared – Dialog and ConfirmDialog on Modal

**Files:**
- Modify: `apps/web/src/ui/Dialog.tsx`, `apps/web/src/ui/ConfirmDialog.tsx`, `apps/web/src/theme/tokens.css` (delete `dialog`, `dialog::backdrop`, `.dlg-in`; keep `.dlg-act` until no caller uses it), `apps/web/test/setup.ts` (delete the `<dialog>` stubs)
- Create: `apps/web/test/Dialog.test.tsx`

**Interfaces:**
- Produces: `Dialog` props unchanged (`open, title, onClose, children, lead?, className?, dismissible?`) plus `ariaLabel?: string` (accessible name when it must differ from the visible title) and `size?: MantineSize | number` (default 600). Renders `Modal` with `withCloseButton={false}`, `closeOnClickOutside={false}`, `closeOnEscape={dismissible}`, `lead` above the title, the title as an `h2`, `className` on the modal content. `ConfirmDialog` props unchanged; Cancel `Button variant="default"`, confirm filled: `danger` → `color="red"`, `go` → `color="green"`.

- [ ] **Step 1: Write the tests** `Dialog.test.tsx` (use `renderWithTheme`, `userEvent`):
```tsx
it("is a dialog named by its title, with the title as a level-2 heading and no close button", …);
  // getByRole("dialog", { name: "Upload" }); getByRole("heading", { level: 2, name: "Upload" }); queryByRole("button", { name: /close/i }) is null
it("ariaLabel overrides the accessible name", …);
it("Escape calls onClose once", …);
it("keeps the dialog open on Escape and on a click outside while work runs", …);   // dismissible={false}: onClose not called, dialog still visible (Review Focus 5)
it("a click outside never closes it", …);                                          // dismissible default
it("returns focus to the opener when it closes", …);                                // open from a button, press Escape, expect(button).toHaveFocus()
it("ConfirmDialog: confirm calls onConfirm then onClose; Cancel only onClose", …);
```
- [ ] **Step 2:** Run → the "no click-outside close", heading and focus cases pass or fail against the native dialog; note which. **Step 3:** Rewrite the two components on `Modal`. **Step 4:** Run `Dialog.test.tsx` → all PASS.
- [ ] **Step 5:** Run all web tests. Every page test that opens a dialog now runs through Mantine; fix test timing only with `findBy…`/`waitFor`, never by changing what is asserted. `apps/web/test/ProjectPage.test.tsx` (upload check with `className="uc"`, lines 592-646) must stay green without edits.
- [ ] **Step 6:** Gate. Commit `feat(web): dialogs on Mantine Modal`.

### Task 4: Shared – MenuButton on Menu, Toast with the Notification look

**Files:**
- Modify: `apps/web/src/ui/MenuButton.tsx`, `apps/web/src/ui/Toast.tsx`, `apps/web/src/theme/tokens.css` (delete the "menus (MenuButton)" block and `.toast*`)
- Test: `apps/web/test/MenuButton.test.tsx`, `apps/web/test/Toast.test.tsx`, `apps/web/test/CandidatesPage.test.tsx:298`, `apps/web/test/AppShell.test.tsx:369-417`, `apps/web/test/TwoFactor.test.tsx` (profile dot)

**Interfaces:**
- Produces: `MenuButton` props and the `MenuItem` union unchanged; `initials` still exported. Target: `pill` → `Button variant="default"` with chevron; `icon` → `ActionIcon variant="subtle"` named by `ariaLabel ?? label`; `profile` → `Button variant="default" radius="xl"` with `Avatar size={30}` (initials) inside `Indicator color="orange" disabled={!dot}` whose dot keeps `title={dot}`. Items: `Menu.Item` (`leftSection` icon, `rightSection` count or chip `Badge` – ok green, warn yellow), `checked` items `role="menuitemradio"` + `aria-checked`, `danger` → `color="red"`, `hint` as a second dimmed line, `{ separator }` → `Menu.Divider` (keeps `role="separator"`), `{ heading, sub }` → `Menu.Label` (sub keeps its full text as `title`). `Toast` props unchanged (`message: ToastMessage | null`): fixed bottom-centre live region `role="status" aria-live="polite"` that always stays mounted and carries `data-shown="true|false"`; inside it a core `Notification withCloseButton={false}` (success tone: green check icon; action as `Button variant="subtle" size="xs"`); 6 s timer pausing on hover/focus unchanged.

- [ ] **Step 1:** `Toast.test.tsx` and `CandidatesPage.test.tsx:298`: replace `toHaveClass("toast", "on")` / `not.toHaveClass("on")` with `toHaveAttribute("data-shown", "true" | "false")`; everything else unchanged. `MenuButton.test.tsx`: its 11 tests are the contract (roles `menu`/`menuitem`/`menuitemradio`, `aria-expanded`, menu labelled by its button, arrows + Enter, Escape returns focus, click outside closes, count read apart from the label) – change only class-based lines, if any.
- [ ] **Step 2:** Run the three files → Toast assertions FAIL (no `data-shown`), menu tests pass on the old component.
- [ ] **Step 3:** Rewrite both components. Where Mantine's default differs from a contract test (e.g. focus moves to the checked or first item on open), add the behaviour in the wrapper instead of weakening the test. **Step 4:** Run → PASS, incl. `AppShell.test.tsx` "a single organization shows no switcher" (exactly one `separator`).
- [ ] **Step 5:** Gate (e2e `members.spec.ts` reads `menuitem` names and toast texts). Commit `feat(web): menus and toasts on Mantine`.

### Task 5: Shared building blocks – Fold, StatusBadge, EmptyState

**Files:**
- Create: `apps/web/src/ui/Fold.tsx`, `apps/web/src/ui/StatusBadge.tsx`, `apps/web/src/ui/EmptyState.tsx`, `apps/web/test/Fold.test.tsx`, `apps/web/test/StatusBadge.test.tsx`

**Interfaces (used by Tasks 7–23):**
- `Fold({ title: string; summary?: ReactNode; order?: 2 | 3; defaultOpen?: boolean; icon?: ReactNode; danger?: boolean; right?: ReactNode; id?: string; children: ReactNode })` – one-item contained `Accordion` (`radius="lg"`). The control sits in a real heading of level `order` (default 2) whose accessible name is exactly `title`; `summary` is shown dimmed next to it and linked with `aria-describedby` (not part of the name); `right` renders after the summary (e.g. points); `danger` gives the red border; the panel stays mounted when closed and is not visible; `id` goes on the panel.
- `StatusBadge({ status: string; color: MantineColor; variant?: "light" | "outline"; icon?: ReactNode; title?: string; children: ReactNode })` – `Badge` with `data-testid="status"` and `data-status={status}` on its root, `icon` as `leftSection`.
- `EmptyState({ icon?: ReactNode; title: string; children?: ReactNode })` – dashed `Paper`, `ThemeIcon variant="subtle"`, title, dimmed text.

- [ ] **Step 1: Write the failing tests.** `Fold.test.tsx`: `getByRole("heading", { level: 2, name: "Danger area" })`; the button inside has `aria-expanded="false"` and `toHaveAccessibleDescription("2 open · 1 joined")`; body text is in the document but `not.toBeVisible()`; after a click `aria-expanded="true"` and the text is visible; `defaultOpen` starts open; state typed into an input in the body survives close + open. `StatusBadge.test.tsx`: `getByTestId("status")` has `data-status="exp"` and text "Expired"; `title` is passed through.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement the three components. **Step 4:** Run → PASS. Gate.
- [ ] **Step 5:** Commit `feat(web): Fold, StatusBadge and EmptyState`.

### Task 6: App shell

**Notes board:** `ImplOrganization.dc.html` section 0; look: `Dashboard.dc.html`, `Members.dc.html` (rail and top bar).
**Files:**
- Modify: `apps/web/src/shell/AppShell.tsx` (the `AppShell` component, `DpaBanner`, `BlockedErase`; **not** `ConfirmEmail` – Task 9), `apps/web/src/theme/tokens.css` (delete the "shell" block once unused)
- Create: `apps/web/src/shell/shell.css` (rail item pill, mobile bottom rail)
- Test: `apps/web/test/AppShell.test.tsx`, e2e `members.spec.ts` (Home link `aria-current`)

**Interfaces:** Consumes `BrandScope`, `MenuButton`. Produces: page content rendered in `AppShell.Main` → `Container size={1180}`.

- [ ] **Step 1:** Read `AppShell.test.tsx`; it queries by role and name (navigation "Main", links, `aria-current`, the Home link's `img` `src`, banners by text). Add one test: `it("the company-logo slot never shows the Vettora image")` – with `logoUrl: null` the top bar has no `img[src="/brand/vettora-icon.svg"]` outside the navigation "Main". Run → PASS on today's markup (guards the migration).
- [ ] **Step 2:** Rebuild with Mantine `AppShell` (`navbar` width 88, `header` height 64; below 700 px the rail becomes the bottom bar as today): rail items `UnstyledButton component={NavLink}` with a 56×32 icon pill (active: primary light background), label `Text size="xs" fw={600}`; Home link with the Vettora icon 36 px; top bar: company logo or name (as today), profile `MenuButton`; alerts (`switcher.error`, DPA banner, blocked-erase card) as `Alert`/`Paper` keeping roles and texts; "Loading…" → centred `Loader` with the text visually hidden in the `role="status"` element.
- [ ] **Step 3:** Run `AppShell.test.tsx` → PASS. Gate. Check by eye at 1440 and 390 px (run the dev servers per `README.md`) that legacy pages still sit correctly inside the new shell.
- [ ] **Step 4:** Commit `feat(web): Mantine app shell`.

### Task 7: Candidate pages A – invitation, waiting, thank-you, link states, legal route

**Notes board:** `ImplCandidate.dc.html` sections 1, 2, 5, 6, 7; look: `Main`, `ScheduledStartCandidate`, `CandidateThankYou`, `CandidateStates`, `CandidateLegal`.
**Files:**
- Modify: `apps/web/src/pages/TakePage.tsx`, `pages/take/Hero.tsx`, `pages/take/Intro.tsx`, `pages/take/Waiting.tsx`, `pages/take/ThankYou.tsx`, `ui/PoweredBy.tsx`, `pages/LegalRoute.tsx`, `theme/tokens.css` (delete "candidate intro", "The candidate waiting page", `.powered`, `.hero*`, `.brandmark` rules once moved)
- Create: `apps/web/src/pages/take/take.css` (hero gradient + blobs, countdown tiles, tertiary welcome box)
- Test: `apps/web/test/TakePage.test.tsx`, `Hero.test.tsx`, `SettingsPage.test.tsx:119-124` (Hero mini preview), `legal.test.tsx` (unchanged), e2e `journey.spec.ts`, `figures.spec.ts`

**Interfaces:** Produces test hooks: `data-testid="company-mark"` on the logo+name slot of `Hero` and of the link-state card; `data-testid="state-card"` on the link-state card; `data-testid="powered-by"` on the footer (still a `<footer>`).

- [ ] **Step 1: Rewrite the class-based assertions** (they must express the same facts):
  - `Hero.test.tsx:8-16`: `.brandmark` → `getByTestId("company-mark")`.
  - `TakePage.test.tsx:255,262`: `.hero .brandmark img` → `within(getByTestId("company-mark")).queryByRole("img")`.
  - `TakePage.test.tsx:269-290`: `.lcard .brandmark` → `within(getByTestId("state-card")).queryByTestId("company-mark")`; `.lcard img[src='/brand/vettora-icon.svg']` → `getByTestId("state-card").querySelector("img[src='/brand/vettora-icon.svg']")` is null; `footer.powered` → `getByTestId("powered-by")`.
  Run → FAIL (no test ids yet).
- [ ] **Step 2:** Migrate per the notes tables. Rulings: practice answers `Radio.Card` in two columns (one column below 480 px); "Read the privacy notice" → a one-item `Accordion variant="contained"` with the same label (not `Fold`: it is not a heading), the notice text untouched; consent `Checkbox`; "Begin assessment" `Button size="lg"` (≥ 44 px) with play icon, `loading` while starting; link-state card `Paper radius="lg" p={36} w={420}` on the brand gradient, rendered by `TakePage` itself (stop using `AuthCard brand={false}` here so Task 9 can drop that variant only if nothing else uses it); loading card → `Loader`. `LegalRoute.tsx`: only its own header (text link "Vettora" → `Anchor`, same href) – `legal/*` untouched.
- [ ] **Step 3:** Run the listed web tests → PASS. Gate incl. bundle check.
- [ ] **Step 4:** Commit `feat(web): candidate invitation pages on Mantine`.

### Task 8: Candidate pages B – test page, submit overlay, preview

**Notes board:** `ImplCandidate.dc.html` sections 3, 4, 8; look: `CandidateTest`, `CandidateFigures`, `CandidateTestStates`, `SubmitBusy`, `CandidatePreview`.
**Files:**
- Modify: `apps/web/src/pages/take/TestPage.tsx`, `pages/projects/PreviewPage.tsx`, `ui/Figure.tsx` (class names and SVG untouched; only move its CSS), `theme/tokens.css` (delete "candidate test", "admin preview bar", busy overlay and figure blocks once moved)
- Create: `apps/web/src/pages/take/test.css` (timer chips, navigator, steps, preview bar), `apps/web/src/ui/figure.css` (`.fig-*`, `--viz-1…8`)
- Test: `apps/web/test/TestPage.test.tsx`, `PreviewPage.test.tsx`, `Figure.test.tsx` (unchanged), `useAttempt.test.ts` (unchanged), e2e `journey.spec.ts`, `figures.spec.ts`

- [ ] **Step 1: Rewrite the class-based assertions and add the pinning tests** in `TestPage.test.tsx`:
  - lines 162-163, 194: `toHaveClass("ans")` / `("flg")` → `toHaveAttribute("data-answered", "true")` / absence, `toHaveAttribute("data-flagged", "true")` (the accessible names "Question 1, answered", "Question 2, flagged" already carry it).
  - lines 245, 262: `.busy-under` → `getByTestId("test-body")` (`toHaveAttribute("inert")` / not).
  - line 385 `html.lg` stays.
  - New: `it("number keys answer the focused question after the move to Radio cards")` – focus the fieldset `#q-0`, press `2`, expect the second radio checked and focus still inside `#q-0`; press Tab, expect focus on the first answer control of the same question (Review Focus 3).
  - New e2e test in `journey.spec.ts` (inside the candidate part, own `test.step`): at viewport 360×740 `document.scrollingElement.scrollWidth <= 360` on the intro and on the test page; restore the viewport after.
  Run → the rewritten and new ones FAIL.
- [ ] **Step 2:** Migrate per the notes tables. Keep: `fieldset` with `id="q-{i}"` and its `legend .pre` (e2e `#q-0 legend .pre`, `#q-0 input`), `tabIndex`, the key handler, `role="timer"` labels, `aria-current="step"`, dialog names "Go to the next section?" / "Submit your answers?", `role="status" aria-live="assertive"` on the busy card, banners `role="status"`. Timer under one minute: red light colours, pulse off with reduced motion. `PreviewPage` no-file/loading/error card keeps today's layout (`AuthCard title="Preview"`).
- [ ] **Step 3:** Run the listed tests → PASS. Gate incl. `node scripts/candidate-bundle.mjs --check`. If the budget fails: first make sure no candidate file imports `@mantine/dates`, `dropzone` or `schedule` (directly or through `StartOptions`/shared modules), then report the number to the controller rather than raising the limit.
- [ ] **Step 4:** Commit `feat(web): candidate test page and preview on Mantine`.

### Task 9: Sign-in & account

**Notes board:** `ImplAuth.dc.html`; look: `AuthSignIn`, `AuthSignUp`, `AuthSignUpStates`, `AuthChoose`, `AuthVerify`, `AuthReset`, `AuthJoin`, `AuthJoinStates`, `AuthConfirmEmail`, `AuthConfirmEmailStates`, `AuthConfirmEmailNarrow`.
**Files:**
- Modify: `apps/web/src/pages/AuthCard.tsx` (`AuthCard`, `Field`, `NewPassword`, `FormError`), `SignIn.tsx`, `SignUp.tsx`, `ChooseWorkspace.tsx`, `Verify.tsx`, `ResetRequest.tsx`, `ResetConfirm.tsx`, `Join.tsx`, `shell/AppShell.tsx` (`ConfirmEmail` only), `theme/tokens.css` (delete "login", "Two-panel auth pages", "Confirm your email", `.invite-note`, `.tf` only if no `.tsx` uses it yet – it will not be: leave `.tf`)
- Create: `apps/web/src/pages/auth.css` (dark brand panel with glows, breakpoints), `apps/web/test/Reset.test.tsx`
- Test: `apps/web/test/AuthCard.test.tsx`, `SignIn.test.tsx`, `SignUp.test.tsx`, `ChooseWorkspace.test.tsx`, `Verify.test.tsx`, `AppShell.test.tsx:111-146`, e2e `auth.spec.ts` + every spec (all sign up / sign in by label)

**Interfaces:** `Field`, `NewPassword`, `FormError`, `PASSWORDS_DIFFER` keep their exports and props (they are imported by `Intro.tsx`, `members/InviteDialog.tsx`, `twofactor/*`, `settings/SecurityCard.tsx`): `Field` → `TextInput` (label, same `autoComplete`/`maxLength`; `readOnly` → `variant="filled"`), `NewPassword` → two `TextInput type="password"` (no eye; hint as `description`; mismatch as `error` with `role="alert"`; `setCustomValidity` kept), `FormError` → `Alert color="red" variant="light"` with `role="alert"` and the same text (renders nothing without a message).

- [ ] **Step 1:** `SignUp.test.tsx:100`: replace the `className === "invite-note"` matcher with `getByText("Sign up with jordan@brightwave.example and your email is confirmed right away.")` + `toBeVisible()`. Add `Reset.test.tsx`: request form (label "Email", button "Send reset link", after success a `role="status"` text) and confirm form (two password fields, mismatch shows "The passwords don't match.", incomplete link shows the alert with the "Request a new one" link) – copy the exact texts from `ResetRequest.tsx` / `ResetConfirm.tsx`. Run → new tests PASS on today's markup, the SignUp one PASSES too (text query); they guard the migration.
- [ ] **Step 2:** Migrate per the notes tables with these rulings: no eye toggle; Vettora mark above the card (logo `alt="Vettora"` `src="/brand/vettora-icon.svg"`), hidden below 900 px where the dark panel shrinks to a header with the mark; breakpoints as `auth.spec.ts` checks (390 and 820 px: panel copy hidden, Vettora image visible, Email field on the first screen; 1024 px: form to the right of the headline); submit `Button fullWidth loading`; `ChooseWorkspace` list keeps `aria-label`/list name "Organizations"; `Verify` keeps `role="status"`/`role="alert"`; confirm-email notes → `Alert` green/blue `role="status"`, yellow `role="alert"`, "Send a new link (0:42)" label unchanged.
- [ ] **Step 3:** Run the listed web tests → PASS. Gate (all e2e specs sign up through these forms; `getByLabel("Password", { exact: true })` must still match exactly one field).
- [ ] **Step 4:** Commit `feat(web): sign-in and account pages on Mantine`.

### Task 10: Two-factor

**Notes board:** `ImplTwoFactor.dc.html`; look: `TwoFactorPrompt`, `TwoFactorSetup`, `TwoFactorSignIn`, `TwoFactorGate`, `TwoFactorRequired`.
**Files:**
- Modify: `apps/web/src/pages/twofactor/TwoFactorSetup.tsx`, `pages/twofactor/TwoFactorScreens.tsx`, `pages/settings/SecurityCard.tsx`, `theme/tokens.css` (delete the "Two-step verification" block and `.code-in` once unused)
- Test: `apps/web/test/TwoFactor.test.tsx`, e2e `two-factor.spec.ts:24,87`

- [ ] **Step 1: Update the tests:**
  - `two-factor.spec.ts:24`: `page.locator(".key2fa")` → `page.getByTestId("secret-key")`.
  - `two-factor.spec.ts:87` and the two "Settings › Security" tests in `TwoFactor.test.tsx`: `getByRole("checkbox", { name: "Require two-step verification" })` → `getByRole("switch", { name: "Require two-step verification" })`.
  - Security summary click (`two-factor.spec.ts:85` and the web tests): click `getByRole("button", { name: "Security" })`; the closed-panel `not.toBeVisible()` assertion stays.
  - `getByLabel("Code")` + `fill`/`type` stay as they are (one text field – ruling).
  Run → FAIL for the test id and the switch role.
- [ ] **Step 2:** Migrate per the notes tables with the rulings: `CodeField` all kinds → one `TextInput` (mono, centred, same placeholders "000 000" / "xxxx-xxxx", same labels); `Steps` → `Stepper size="sm" allowNextStepsSelect={false}` with `aria-label="Steps"`; QR SVG unchanged in a bordered `Paper`, key in `Code data-testid="secret-key"`; backup codes stay a `ul aria-label="Backup codes"`; notes → `Alert` (err keeps `role="alert"`); banner → `Alert role="status"` with the same `sessionStorage` key; `SecurityCard` → `Fold title="Security"` (closed at first, summary line as `summary`), `Switch` (controlled, opens the dialog), `Progress aria-hidden`, people list with `Badge color="yellow"` "Off"; dialogs through `Dialog` (no X, also on setup step 3).
- [ ] **Step 3:** Run `TwoFactor.test.tsx`, `SettingsPage.test.tsx`, `MembersPage.test.tsx` → PASS. Gate.
- [ ] **Step 4:** Commit `feat(web): two-factor screens on Mantine`.

### Task 11: Projects A – list, All projects, new/edit project dialog, state badge, pager

**Notes board:** `ImplProjects.dc.html` sections 0, 1, 2, 9, 10; look: `Projects`, `NewProjectDialog`, `ProjectConfirmDialogs`, `ProjectEmptyStates`, `ProjectStates`.
**Files:**
- Modify: `apps/web/src/pages/projects/ProjectsPage.tsx`, `AllProjects.tsx`, `ProjectDialog.tsx`, `states.ts` (remove `STATE_CHIP` when its last user is gone – Task 12), `theme/tokens.css` ("projects", "projects by state" blocks as they empty)
- Create: `apps/web/src/pages/projects/ProjectStateBadge.tsx`, `apps/web/src/ui/Pager.tsx`
- Test: `apps/web/test/ProjectsPage.test.tsx`, `AllProjects.test.tsx:99,156-181,204,239,244`, e2e `journey.spec.ts:70`, `project-states.spec.ts:22,56`

**Interfaces:**
- Produces: `ProjectStateBadge({ status: ProjectStatus })` – `StatusBadge` with `status={status}`, label `STATE_LABEL[status]`, colours from Global Constraints (Archived `variant="outline"`). `Pager({ label: string; page: number; pages: number; onPage: (p: number) => void; perPage?: number; perPageOptions?: number[]; onPerPage?: (n: number) => void; summary?: string })` – `nav aria-label={label}` with the summary text, an optional rows `Select aria-label="Rows per page"` and Mantine `Pagination` (Previous/Next named "Previous page"/"Next page" as today – verify the names in `AllProjects.tsx`); `pageWindow` stays exported from `AllProjects.tsx`.

- [ ] **Step 1: Rewrite the class-based assertions:**
  - `AllProjects.test.tsx:99` `closest("details")` + `open` → the `Fold` control `getByRole("button", { name: "All projects" })` has `aria-expanded="true"` by default.
  - `:156,181` `selectOptions(combobox "Rows per page", "25")` → `chooseOption(user, getByRole("textbox"|"combobox", { name: "Rows per page" }), "25")` (whichever role Mantine `Select` exposes).
  - `:166` `.pager-b > .pg` → the names of `within(pages).getAllByRole("button")` that are numbers (the "…" gap is asserted by the missing numbers).
  - `:204` `toHaveClass("tb")` → the button is an enabled `button` named "Activate" with a tooltip (drop the class check).
  - `:239,244` `toHaveClass("st", "ps-deleted" | "ps-ready")` → `within(row).getByTestId("status")` has `data-status="deleted" | "ready"`.
  - e2e `journey.spec.ts:70`, `project-states.spec.ts:56`: `page.locator("summary", { hasText: "All projects" })` → `page.getByRole("button", { name: "All projects" })` (the panel is open by default – keep the click only if the test needs it closed/open as before; read the step). `project-states.spec.ts:22`: `.locator(".st")` → `.getByTestId("status")`. If an e2e locator changed here is also used on a page migrated later, add the same `data-testid` to that page's legacy element in this task.
  Run → FAIL.
- [ ] **Step 2:** Migrate per the notes tables: active cards `Paper component="button"` in `SimpleGrid` (hover lift allowed), All projects → `Fold defaultOpen`, filter buttons keep `aria-pressed` and the count in the name, table → `Table` with name `Anchor component={Link}`, row quick action `ActionIcon` + `Tooltip`, row menu through `MenuButton`, empty states → `EmptyState`, `ProjectDialog`: templates `Fold`-like accordion closed by default (count `Badge`, "Use" keeps its `aria-label`), `TextInput`/`Textarea autosize`/`NumberInput` (1–90), errors unchanged.
- [ ] **Step 3:** Run the two web test files → PASS. Gate.
- [ ] **Step 4:** Commit `feat(web): projects list on Mantine`.

### Task 12: Projects B – project page header, tabs, banners, Evaluations tab

**Notes board:** `ImplProjects.dc.html` sections 3, 4, 5; `ImplEvaluations.dc.html` section 4; look: `ProjectPage`, `ProjectStateHeaders`.
**Files:**
- Modify: `apps/web/src/pages/projects/ProjectPage.tsx` (header, tabs, banner, notice – not the Assessment tab body), `pages/evaluations/EvaluationsTab.tsx`, `pages/projects/states.ts`, `theme/tokens.css` ("project page" header/tab rules)
- Test: `apps/web/test/ProjectPage.test.tsx:222,389,412,430-431`, `EvaluationsTab.test.tsx:56,72,90-100`, e2e `project-states.spec.ts:98-116`

**Interfaces:** Produces `ResultBadge`/status badges inside `EvaluationsTab.tsx` built on `StatusBadge` (still exported under today's name `ResultChip` – `EvaluationPage.tsx` imports it).

- [ ] **Step 1: Rewrite:**
  - `ProjectPage.test.tsx:222,431` `.notice` / `p.notice[role=status]` → `getByRole("status")` filtered by the text.
  - `:389` `a.back` → `getByRole("link", { name: <the back link's text, from ProjectPage.tsx> })`.
  - `:412` `toHaveClass("st", "ps-active")` → `getByTestId("project-state")` has `data-status="active"` and text "Active" (the header badge gets `data-testid="project-state"` through a wrapper `span`).
  - `:430` `banner.closest("p")` without a role → the banner element found by its text has no `role="alert"` ancestor (`closest("[role=alert]")` is null).
  - `EvaluationsTab.test.tsx:56` `.stat` → `getAllByTestId("stat")` texts; `:72` `.chip[title^=left]` → `within(row).getByTitle(/^left the page/)`; `:90-100` `selectOptions` → `chooseOption`.
  - e2e `project-states.spec.ts:98-116`: `page.locator(".ph .st")` → `page.getByTestId("project-state")`.
  Run → FAIL.
- [ ] **Step 2:** Migrate: header `Group` (title + `ProjectStateBadge`, actions right in every state), state banner as `Alert variant="light"` **without** `role="alert"` (pass `role={undefined}`), notice as `Alert color="green" role="status"`, `Tabs` text only with the URL search param and default tab unchanged; Evaluations tab: stat tiles `Paper data-testid="stat"`, three `Select`s named "Status", "Result", "Decision", table rows clickable as today, badges with icons (Submitted stays **green with a check**, as the app – the board's violet is a drawing difference), activity badge keeps its `title`, "Download CSV" `Button variant="subtle"`, empty/loading states → `EmptyState` / `Loader`.
- [ ] **Step 3:** Run both web files → PASS. Gate. Commit `feat(web): project page and evaluations tab on Mantine`.

### Task 13: Projects C – Assessment tab, guide, questions, upload and upload check

**Notes board:** `ImplProjects.dc.html` sections 6, 7, 8, 11; look: `ProjectAssessment`, `UploadCheck`, `AssessmentGuideProposal`, `ProjectQuestionEdit`.
**Files:**
- Modify: `apps/web/src/pages/projects/AssessmentGuide.tsx`, `AssessmentView.tsx`, `QuestionDialog.tsx`, `UploadZone.tsx`, `ProjectPage.tsx` (Assessment tab body), `theme/tokens.css` ("Upload check dialog", `.ag-*`, `.drop`, `.qa` rules)
- Test: `apps/web/test/ProjectPage.test.tsx:123,234-298,523,592-646`, e2e `assessment-guide.spec.ts:59-76`, `figures.spec.ts:35-53,79,92`

- [ ] **Step 1: Rewrite:**
  - `:523` `.ag-step > b` → `within(guide).getAllByTestId("guide-step-title")` texts.
  - `:592,593,626,646` `.uc-step(.fail|.done)` → `within(dialog).getAllByRole("listitem")` filtered by `data-step` (`toHaveAttribute("data-step", "fail" | "done" | "now" | "todo")`) with the same texts ("Reading the file: done" …).
  - `:123` `input[type=file]`, `:234-298` `closest("li")`, `:621` `closest("figure")` stay (Dropzone renders a file input; the Q&A list stays `ol > li`; the preview stays a `figure`).
  - e2e `figures.spec.ts:53` `.uc-step.fail` → `refused.locator('[data-step="fail"]')`; `:92` `page.locator("summary", { hasText: "Questions and answers" })` → `page.getByRole("button", { name: "Questions and answers" })`; `assessment-guide.spec.ts` keeps `#aiguide`, `#aiguide pre`, `#upload-assessment button`.
  Run → FAIL.
- [ ] **Step 2:** Migrate: guide → `Fold id="aiguide"` closed by default, steps `SimpleGrid cols={3}` with titles in `b data-testid="guide-step-title"`, prompt in `pre#aiprompt` inside the panel; assessment card `Paper` + gray `Badge`s + `Table`; Q&A → `Fold title="Questions and answers"`; `QuestionDialog`: `Textarea`s, Type `SegmentedControl`, Points `NumberInput min={0}`; upload → `Dropzone` (`import "@mantine/dropzone/styles.layer.css"` in `UploadZone.tsx`; `accept` JSON, max size and texts exactly as today's checks in `UploadZone.tsx`) inside a wrapper `id="upload-assessment"` with a "Choose file" `Button` that receives focus from the guide's "Upload below" button; upload check dialog through `Dialog className="uc" dismissible={false}` while checking, steps `li data-step=…` with the visually hidden ": done / : failed" text, problems `Alert color="red" role="alert"`, tip `Alert color="blue"`.
- [ ] **Step 3:** Run `ProjectPage.test.tsx` → PASS. Gate. Commit `feat(web): assessment tab and upload check on Mantine`.

### Task 14: Candidates A – project Candidates tab, start options ("Anytime"), change start

**Notes board:** `ImplCandidates.dc.html` sections 0, 1, 3; look: `ProjectCandidates` (without the calendar), `ScheduledStartTeam`.
**Files:**
- Modify: `apps/web/src/pages/projects/ProjectCandidates.tsx`, `pages/projects/ChangeStartDialog.tsx`, `pages/candidates/StartOptions.tsx`, `theme/tokens.css` ("Project page, Candidates tab", "Start later" blocks)
- Test: `apps/web/test/ProjectCandidates.test.tsx`, e2e `journey.spec.ts:26` and the start flow

**Interfaces:** `StartForm`, `initialStart`, `startChoiceOf`, `inviteOptionsOf`, `useStartForm`, `localDate`, `zoneName` keep their signatures and string formats (`date` `yyyy-mm-dd`, `time` `HH:mm`); the pickers convert at the edge. `StartChoiceFields` and `StartOptions` keep their props.

- [ ] **Step 1: Tests first.** In `ProjectCandidates.test.tsx`:
  - New: `expect(within(dialog).getByRole("radio", { name: /^Anytime/ })).toBeInTheDocument()` and no radio named /^Now/; the hint "They can begin as soon as they open the link." is shown.
  - New (Review Focus 4), with `vi.setSystemTime(new Date(2026, 9, 24, 23, 58))` (the night before a daylight-saving change in Europe) – unit tests on `startChoiceOf`: `{ mode: "at", date: "2026-10-25", time: "00:02" }` → "Pick a start time at least 5 minutes from now."; time `"00:04"` → `{ mode: "at", at: <local 00:04> }`; and on `inviteOptionsOf` with `expiryTouched` and an expiry the day before the start → "The link can't expire before the assessment opens.".
  - Existing queries by "Date" / "Time" labels (if any in this file) → one field `getByLabelText("Date and time")`; set its value by typing in the picker input or through the form helpers.
  - Status assertions by class (none in this file today – confirm) and `journey.spec.ts:26` `statusOf` `.locator(".st")` → `.getByTestId("status")`.
  Because `statusOf` is also used on the Candidates page, which stays legacy until Task 18, add `data-testid="status"` to its legacy status `span` in `CandidatesPage.tsx` in this task (one attribute, no look change).
  Run → FAIL ("Anytime", test id).
- [ ] **Step 2:** Migrate: `StartChoiceFields` → `Radio.Group` (legend "When can they start?") of `Radio.Card`s in today's order Anytime · At a set time · Manual start (Manual start with a "Default" `Badge`); under "At a set time" a `DateTimePicker label="Date and time"` (`minDate` = now + 5 min, value built from `form.date`/`form.time`, `onChange` writes both back) and the time-zone hint with a globe icon; coordinator → `Select searchable label="Coordinator"` (options "Name (you) · Role" text as today, rendered with avatar + role badge; "No coordinator" only while none is set; hint unchanged; the separate "Find a coordinator" box goes); "Link expires on" → `DatePickerInput` (`minDate` = start day or today; shown value from `shownExpiry`; picking sets `expiryTouched`). Table → `Paper` + `Table`; status → `StatusBadge` (colours from Global Constraints, icons for Scheduled/Waiting); filter buttons keep `aria-pressed` and names like "Waiting for start 2"; Start / Start now `Button size="xs" color="green"` with the same accessible names; copy/resend `ActionIcon` + `Tooltip` with today's `aria-label`s; search `TextInput` with today's `aria-label`.
- [ ] **Step 3:** Run `ProjectCandidates.test.tsx`, `CandidatesPage.test.tsx` (its dialog embeds `StartOptions`; adapt only the Date/Time/coordinator queries) → PASS. Gate.
- [ ] **Step 4:** Commit `feat(web): candidates tab and start options on Mantine; "Anytime"`.

### Task 15: Candidates B – invite dialog (chip picker, folded new candidate, "Invite N")

**Notes board:** `ImplCandidates.dc.html` section 4; look: `InviteMantine`, `InviteMantineSetTime` (`InviteToday`/`InviteDialog` are comparisons, not targets).
**Files:**
- Modify: `apps/web/src/pages/projects/InviteToProjectDialog.tsx`
- Test: `apps/web/test/ProjectCandidates.test.tsx:233` and the two invite-dialog tests ("invites an existing candidate and a new one…", "the invite dialog asks for a choice…")

- [ ] **Step 1: Rewrite the two tests to the new interaction, same outcomes:** dialog still found by `getByRole("dialog", { name: "Invite candidates to Backend round" })`; pick an existing candidate with `chooseOption(user, within(dialog).getByRole("textbox", { name: "Your candidates" }), /Lea Brandt/)` and expect a pill "Lea Brandt"; `getByLabelText("Full name")` is absent until `user.click(getByRole("button", { name: "Add a new candidate" }))`; button names: nothing picked → "Invite"; one → "Invite 1"; one picked + a typed name → "Invite 2"; the request bodies and the error texts ("Tick a candidate or add a new one.", "Enter the new candidate's name.", "Enter the new candidate's email.") unchanged. Run → FAIL.
- [ ] **Step 2:** Implement: `Dialog title="Invite candidates" ariaLabel={`Invite candidates to ${projectName}`} size="lg"`; under the title a dimmed line `{projectName}` · "Each candidate gets an email with a personal link to this project only."; `MultiSelect searchable label="Your candidates" placeholder="Filter by name or email"` (option label "Name email", value id; hidden when there are no candidates); "Add a new candidate" `Button variant="subtle"` with `aria-expanded` toggling a `Collapse` holding Full name, Email, Extra time (`Select`: None, +25%, +50%, +100%); closing the section does not clear typed values; `StartOptions`; `FormError`; footer Cancel `variant="default"`, submit with send icon `count >= 1 ? `Invite ${count}` : "Invite"`, `loading` while sending. Mutation logic unchanged.
- [ ] **Step 3:** Run → PASS. Gate (e2e `journey.spec.ts` invites from the Candidates page dialog, not this one – confirm it stays green). Commit `feat(web): invite dialog with candidate picker and "Invite N"`.

### Task 16: Candidates tab month calendar

**Notes board:** `ImplCandidates.dc.html` section 5; look: `CandidatesCalendar` (states b–e), `ProjectCandidates` (state a, hidden).
**Files:**
- Create: `apps/web/src/pages/projects/calendarEvents.ts`, `apps/web/src/pages/projects/CandidatesCalendar.tsx`, `apps/web/src/pages/projects/calendar.css`, `apps/web/test/calendarEvents.test.ts`
- Modify: `apps/web/src/pages/projects/ProjectCandidates.tsx` (mount between the title row and the search/filter row; day filter)
- Test: `apps/web/test/ProjectCandidates.test.tsx`, e2e `journey.spec.ts`

**Interfaces:**
```ts
// calendarEvents.ts
export type CalendarEventKind = "invited" | "opens" | "submitted" | "expires";
export type CalendarEvent = { kind: CalendarEventKind; at: number; day: string /* local yyyy-mm-dd */; invitationId: string; name: string; short: string /* "Noor H." */; label: string };
export function calendarEvents(rows: { name: string; invitation: InvitationView }[], now: number): CalendarEvent[];
export function eventsByDay(events: CalendarEvent[]): Map<string, CalendarEvent[]>;   // each day ordered by `at`, then name
// CandidatesCalendar.tsx
export function CandidatesCalendar(props: { events: CalendarEvent[]; day: string | null; onDay: (day: string | null) => void }): JSX.Element;
```
Rules (spec + notes): **invited** from `sentAt` (none when null), label "{short} invited"; **opens** from `opensAt` only while `state === "scheduled"`, label "{HH:mm} {short} opens"; **submitted** from `submittedAt`, label "{short} submitted"; **expires** from `expiresAt` only for states `invited`, `not_sent`, `scheduled`, `waiting`, `expired` (not `in_progress`/`submitted`), label "{short} link expires" or, when `expiresAt < now`, "{short} link expired". Manual starts have no date. Days are the browser's local days (`localDate` from `StartOptions.tsx`).

- [ ] **Step 1: Write the failing unit tests** `calendarEvents.test.ts` (fixtures with `*.example` emails; run under `TZ=Europe/Bucharest` by setting `process.env.TZ` at the top of the file): each rule above incl. the negatives (null `sentAt`; `opensAt` set but state `invited` → no "opens"; `waiting` → no "opens"; `in_progress` → no "expires"); an event at local 23:59 and one at 00:01 the next day land on different `day`s although the same UTC date (Review Focus 4); the day of the autumn daylight-saving change (25 Oct 2026) holds events at 00:30 and 23:30; ordering inside a day; `short` for one-word and three-word names.
- [ ] **Step 2:** Run → FAIL. Implement `calendarEvents.ts` → PASS.
- [ ] **Step 3: Write the failing component tests** in `ProjectCandidates.test.tsx` with `vi.setSystemTime(new Date(2026, 11, 12, 10, 0))`: heading "Calendar · December 2026"; a day button named "8 December, 3 events" (`aria-pressed="false"`); clicking it filters the table to the rows with an event that day, shows a chip "8 Dec" with a button "Remove the day filter 8 Dec", the line "3 candidates with something on 8 Dec: 2 invited, 1 submitted." and status filter counts within the day; clicking the day again, the ×, or "Next month" clears the filter; a day with 5 events shows 2 chips and a button "+3 more" opening a popover listing all 5 with full names and "List these candidates"; "Next month" twice → "Nothing in February 2027" + "Invitations sent, set-time starts, submissions and link expiries show up here." + "Back to today"; "Hide calendar" (`aria-expanded`) collapses it, shows the month counts "Invited 10 · Opens 1 · Submitted 6 · Link expires 4" (fixture numbers) and "Show calendar", and the choice survives a remount (`localStorage` key `vettora.projectCalendar`); a manual-start invitation waiting produces no event; with `matchMedia("(max-width: 700px)")` mocked true, a week agenda titled "7 – 13 Dec 2026" with "Previous week"/"Next week" lists only days with events.
- [ ] **Step 4:** Implement `CandidatesCalendar` with `@mantine/schedule` `MonthView` (`import "@mantine/schedule/styles.layer.css"` here; `firstDayOfWeek={1}`, `onDayClick`, `renderEvent` drawing light `Badge size="sm"` chips – invited blue, opens yellow, submitted grape, expires red –, own "+N more" `Popover`; day cells must be buttons with the `aria-label`/`aria-pressed` above – if `MonthView` cannot give that or the custom chips, use `@mantine/dates` `Calendar` with `renderDay`, the spec's fallback, and say so in the commit body). Card `Paper`, header: `Title order={3}`, "Today", "Previous month", "Next month", "Hide calendar"; legend line "Manual starts have no date, so they are not shown. Click a day to list only its candidates."; `Collapse`; `useLocalStorage`; narrow agenda through `useMediaQuery("(max-width: 700px)")`. In `ProjectCandidates.tsx` the day filter ANDs with search and status; CSV exports what is shown.
- [ ] **Step 5:** Run → PASS. Add one e2e assertion to `journey.spec.ts` only if the journey already invites with a set time; otherwise none (do not lengthen the journey). Gate incl. bundle check (the schedule package must not reach the candidate chunks).
- [ ] **Step 6:** Commit `feat(web): month calendar on the project Candidates tab`.

### Task 17: Calendar invite (.ics) with set-time invitations

**Files:**
- Create: `apps/api/src/email/ics.ts`, `apps/api/test/ics.test.ts`
- Modify: `apps/api/src/email/mailer.ts` (`Mail.calendar`, `SmtpMailer`), `apps/api/src/email/graph-mailer.ts`, `apps/api/src/candidates/routes.ts:31-40`, `apps/api/src/candidates/invitations.ts` (`StartChoice`, `InviteOptions`, `invite`, `prepare`), `apps/web/src/api.ts:374`, `apps/web/src/pages/candidates/StartOptions.tsx`
- Test: `apps/api/test/invitation-start.test.ts`, `apps/api/test/graph-mailer.test.ts`, `apps/web/test/ProjectCandidates.test.tsx`

**Interfaces:**
```ts
// ics.ts
export function invitationIcs(e: { uid: string; start: number; minutes: number; summary: string; description: string; url: string; organizer: string; attendee: string; now: number }): string;
// mailer.ts
export interface Mail { to: string; subject: string; text: string; html?: string; calendar?: { ics: string } }
// invitations.ts and web api.ts
export type StartChoice = { mode: "now" } | { mode: "at"; at: number; calendarInvite?: boolean } | { mode: "manual" };
// StartOptions.tsx
export type StartForm = { …existing fields; calendarInvite: boolean };   // initialStart(): true
```
Rules: the event is attached only when the invite body has `start.mode === "at"` **and** `calendarInvite === true`. `calendarInvite` with any other mode → 400 (`.strict()` on the `now` and `manual` branches of a separate `inviteStart` union used by `inviteBody`; the change-start route keeps today's `startChoice` schema and never sends an event – owner answer). Resend sends no event (the choice is not stored). Event: `METHOD:REQUEST`, `UID:invitation-<invitationId>@<host of app.config.appUrl>`, `DTSTAMP`/`DTSTART`/`DTEND` in UTC (`YYYYMMDDTHHMMSSZ`), `DTEND` = start + 60 minutes, `SUMMARY` = project name, `DESCRIPTION` = "{workspace} assessment on Vettora. Open your personal link from the invitation email.", `URL` omitted (the personal link stays only in the email body), `ORGANIZER` = the address of `config.mailFrom` (`senderAddress`), `ATTENDEE;RSVP=FALSE` = the candidate's email, CRLF line ends, text values escaped (`\\`, `\;`, `\,`, `\n`) and lines folded at 75 octets. `SmtpMailer`: `icalEvent: { method: "REQUEST", content: ics }`. `GraphMailer`: `message.attachments = [{ "@odata.type": "#microsoft.graph.fileAttachment", name: "invite.ics", contentType: "text/calendar; charset=utf-8; method=REQUEST", contentBytes: <base64> }]`. Mail failures and logging rules unchanged (never log the address).

- [ ] **Step 1: Write the failing tests.**
  - `ics.test.ts`: for start `Date.UTC(2026, 11, 15, 7, 0)` the text contains `DTSTART:20261215T070000Z`, `DTEND:20261215T080000Z`, `METHOD:REQUEST`, the UID; every line ends with `\r\n` and is ≤ 75 octets; summary `Backend; round, "A"\nline2 – ȘȚ` comes out escaped and unfolds back to the same text; a 300-character summary folds and unfolds intact (Review Focus 2).
  - `invitation-start.test.ts`: invite with `{ mode: "at", at, calendarInvite: true }` → `t.mailer.sent.at(-1)!.calendar!.ics` contains `DTSTART:` for `at` and `SUMMARY:` of the project; `calendarInvite: false` or absent → `calendar` undefined; `{ mode: "manual", calendarInvite: true }` and `{ mode: "now", calendarInvite: true }` → 400; change-start to another time sends no mail; resend → mail without `calendar`.
  - `graph-mailer.test.ts`: a mail with `calendar` posts one `fileAttachment` named `invite.ics` whose decoded `contentBytes` equals the ics; without `calendar` no `attachments` key.
  - Web `ProjectCandidates.test.tsx`: the checkbox "Attach calendar invite to email" is absent for Anytime and Manual start, appears ticked after choosing "At a set time"; the invite request body has `start.calendarInvite === true`; unticked → `false`; `ChangeStartDialog` shows no such checkbox.
  Run → FAIL.
- [ ] **Step 2:** Implement API (ics, mailers, schema, `invite` passes `options.start.calendarInvite` to `prepare`, which adds `calendar` to the prepared mail). **Step 3:** Implement web: `Checkbox` under the time-zone hint inside `StartChoiceFields`, shown only when a new prop `withCalendarInvite` is set (the two invite dialogs pass it through `StartOptions`; `ChangeStartDialog` does not); `startChoiceOf` adds `calendarInvite` only when given the flag.
- [ ] **Step 4:** Run the four test files → PASS. Gate.
- [ ] **Step 5:** Commit `feat: calendar invite with set-time invitations`.

### Task 18: Candidates C – Candidates page and its dialogs

**Notes board:** `ImplCandidates.dc.html` section 2; look: `Candidates`.
**Files:**
- Modify: `apps/web/src/pages/candidates/CandidatesPage.tsx`, `CandidateDialog.tsx`, `EraseDialog.tsx`, `InvitationChip.tsx`, `status.ts` (add `STATUS_COLOR: Record<CandidateStatus, MantineColor>`), `theme/tokens.css` ("candidates" block)
- Test: `apps/web/test/CandidatesPage.test.tsx:150,154,410-589,464,630,694`, e2e `journey.spec.ts`

- [ ] **Step 1: Rewrite:** `:150,154,630,694` `toHaveClass("st", "s-exp" | "s-not" | "s-prog" | "s-rev")` → `within(row).getByTestId("status")` has `data-status` `"expired" | "not_invited" | "in_progress" | "to_review"` (use the real `CandidateStatus` keys from `status.ts`) and the same text; `:464` `selectOptions("Extra time", "+50%")` → `chooseOption`; project `checkbox`es in the dialog stay checkboxes (`Checkbox`). Run → FAIL.
- [ ] **Step 2:** Migrate per the notes table: title row, search, "Status: All" through `MenuButton`, usage line `Progress`, `Table`, `StatusBadge`, `InvitationChip` → gray light `Badge` with folder icon, row menu, `CandidateDialog` (fields `TextInput`, Extra time `Select`, project `Checkbox`es, `StartOptions withCalendarInvite`), `EraseDialog`.
- [ ] **Step 3:** Run → PASS. Gate. Commit `feat(web): candidates page on Mantine`.

### Task 19: Evaluations

**Notes board:** `ImplEvaluations.dc.html` sections 1–3; look: `Evaluation`, `EvaluationTimeline`, `EvaluationStates`.
**Files:**
- Modify: `apps/web/src/pages/evaluations/EvaluationPage.tsx`, `Charts.tsx` (markup and class names unchanged; CSS moves), `theme/tokens.css` ("evaluations", timeline, `--tl-*` blocks)
- Create: `apps/web/src/pages/evaluations/charts.css`
- Test: `apps/web/test/EvaluationPage.test.tsx:141,167-171,250-294`, `EvaluationCharts.test.tsx` (unchanged), `pdf.test.ts` (unchanged), e2e `journey.spec.ts:163-171`

- [ ] **Step 1: Rewrite:** `:141` `.stat small` / `.closest(".stat")` → `getAllByTestId("stat")` found by its label text; `:167,171` `summary *` + `closest("details")` → the `Fold` control `getByRole("button", { name: "A · Reading" })` and its panel (`aria-controls`); `:250-290` `.closest(".card")` → `getByTestId("activity-card")` (the `.evlist`, `.ev-inc`, `.tl-names` selectors stay); e2e `:163` `page.locator(".card").filter(…)` → `page.getByTestId("activity-card")`; `:171` stays (SegmentedControl renders radios with labels inside `role="radiogroup"` named "Decision" – verify, else set `aria-label="Decision"` on the root). Run → FAIL.
- [ ] **Step 2:** Migrate per the notes tables with the rulings: score tile on the brand gradient (`--hero1 → --hero2`); Result/decision badges through `StatusBadge`; charts keep markup, restyled (track gray.1, fill primary, radius 5, 10 px); decision `SegmentedControl` with coloured labels + icons (Advance green, Hold orange, Reject red); answers → `Fold` per section with points in `right`, per question a bordered `Paper` with green/red left edge and the hidden "Correct"/"Incorrect" text; timeline fixed colours, dark values via `light-dark()` in `charts.css`; "Preparing…" → `Button loading` (accessible name still "Preparing…"); "Loading…" → `Loader` + hidden text; retake confirm through `ConfirmDialog`.
- [ ] **Step 3:** Run the listed tests → PASS. Gate. Commit `feat(web): evaluations on Mantine`.

### Task 20: Organization A – dashboard and referrals

**Notes board:** `ImplOrganization.dc.html` section 1; look: `Dashboard`.
**Files:** Modify `apps/web/src/pages/dashboard/DashboardPage.tsx`, `Referrals.tsx`, `theme/tokens.css` ("Home dashboard" block); Create `apps/web/src/pages/dashboard/dashboard.css`. Test: `apps/web/test/DashboardPage.test.tsx:89`.

- [ ] **Step 1:** `DashboardPage.test.tsx` queries by text/role; line 89 needs the hero sentence inside a `<p>` – keep it a `Text component="p"`. Add no test. Run → PASS before the change.
- [ ] **Step 2:** Migrate per the notes table with the rulings: the usage ring (hand-made SVG, white on the gradient, `role="img"` label) and the referral block (dark navy) **keep today's look** – move their CSS to `dashboard.css`, only fonts/radius follow the theme; hero on the brand gradient; four number tiles `SimpleGrid` of `Paper` + `ThemeIcon`; "Waiting for your decision" rows with `Avatar`, `Progress` and "Open" `Button variant="default" size="xs"`; "This week" CSS bars kept; funnel `Progress`; active project cards with `ProjectStateBadge`; recent decisions list; empty states texts unchanged.
- [ ] **Step 3:** Run → PASS. Gate. Commit `feat(web): dashboard on Mantine`.

### Task 21: Organization B – members and invitations

**Notes board:** `ImplOrganization.dc.html` sections 2, 3; look: `Members`, `InviteDialog` (members) – note `EmailOrgInvite` is an email, not a target.
**Files:** Modify `apps/web/src/pages/Members.tsx`, `pages/members/InvitationsTable.tsx`, `InviteDialog.tsx`, `HandOverDialog.tsx`, `theme/tokens.css`. Test: `apps/web/test/MembersPage.test.tsx`, `AppShell.test.tsx:68-110`, `TwoFactor.test.tsx:178`, e2e `members.spec.ts`.

- [ ] **Step 1:** These tests use roles, names and `closest("tr")` only. Read `members.spec.ts` and list the names it needs (heading "Members · 3", button "Actions for {name}", menu items, dialog label "Email", buttons "Send invitation"/"Cancel", "They join as a member.", toast texts). Run → PASS before the change.
- [ ] **Step 2:** Migrate per the notes tables: `Table` with the hidden caption and hidden "Actions" header kept; member cell `Avatar` + name + email; role `Badge` (Owner primary, Admin blue, Member gray), "Email not confirmed" yellow with `Tooltip`; 2FA `Badge` On green / Off yellow; row menu through `MenuButton variant="icon"`; invitations table states (pending, expired, not sent), Resend `Button variant="default" size="xs"`, copy `ActionIcon` + `Tooltip`; invite dialog: `TextInput type="email" label="Email"`, role `Radio.Card`s (none for members), link note with clock icon, "Send invitation" `loading`; no close X.
- [ ] **Step 3:** Run → PASS. Gate. Commit `feat(web): members on Mantine`.

### Task 22: Organization C – settings

**Notes board:** `ImplOrganization.dc.html` section 4; look: `Settings`, `SettingsDangerArea`.
**Files:** Modify `apps/web/src/pages/settings/SettingsPage.tsx` (`SecurityCard` was done in Task 10), `theme/tokens.css` ("settings", "Collapsible settings cards"). Test: `apps/web/test/SettingsPage.test.tsx:86,119-124,211,259-260`, e2e `members.spec.ts:99-119`, `two-factor.spec.ts:95`.

- [ ] **Step 1: Rewrite:** `:211` `closest("details")` + `open` → `getByRole("heading", { name: "Danger area" })` contains a button with `aria-expanded="false"`; `:86` `selectOptions("Keep candidate data for", …)` → `chooseOption`; `:260` selector gets `:not([type=hidden])` (Mantine `Select` adds a hidden input) – the "> 10 controls, each with an accessible name" assertion stays. Run → FAIL.
- [ ] **Step 2:** Migrate per the notes table: one `Paper` form with `Title order={2}` sections; read-only `Alert color="gray"` "Only admins can change these settings."; brand colour: the 7 swatch buttons (`aria-label="Colour #…"`, `aria-pressed`) + `ColorInput format="hex" label="Custom colour"` replacing `input type="color"` (hint unchanged); logo `FileButton` (same accept list as `readLogo.ts`) + "Remove"; preview stays `Hero mini` inside the `brandVars(d.brandColor)` wrapper (`--hero1` read by the test at 119-124); privacy notice `Textarea autosize minRows={5} maxLength={3000}` – **its default text/placeholder is not edited**; retention `Select` (1–24 months); Discard/Save with the "Settings saved." status as today; notifications `Switch`; Danger area → `Fold title="Danger area" danger` (closed at first, owner only), delete button disabled until the name matches and a password is typed.
- [ ] **Step 3:** Run → PASS. Gate. Commit `feat(web): settings on Mantine`.

### Task 23: Platform admin A – page, sections, last week, activity, unlock

**Notes board:** `ImplPlatform.dc.html` sections 1, 3; look: `Platform`, `PlatformBlockDialog`, `TwoFactorSignIn` (for the unlock screen).
**Files:** Modify `apps/web/src/pages/platform/PlatformPage.tsx`, `Section.tsx`, `LastWeek.tsx`, `Activity.tsx`, `PlatformUnlock.tsx`, `theme/tokens.css` ("Platform:" blocks used by these files); Create `apps/web/src/pages/platform/platform.css` (CSS bars). Test: `apps/web/test/PlatformPage.test.tsx` (lines up to ~530 and 642-647), `PlatformUnlock.test.tsx`.

- [ ] **Step 1: Rewrite:** `:644` `table.className === "pc-table"` → `closest("table")` has `data-testid="companies-table"` (the `svg.lucide-lock` / `svg.lucide-lock-keyhole-open` icon checks stay – Lucide icons are kept); `:262` `closest("section")` for "Last week" → keep a `section` element around that card. The section tests (`aria-expanded`, `toHaveAccessibleDescription`) and `group "Activity type"` with `aria-pressed` buttons stay as they are. Run → FAIL only for the test id.
- [ ] **Step 2:** Migrate: `Section.tsx` becomes a thin wrapper over `Fold` (same props as today, closed at first, body stays mounted); last-week tiles `SimpleGrid` with CSS bars and `Tooltip` per bar, figure `aria-label` kept; activity filters stay `aria-pressed` buttons styled as pills; search `TextInput`; `Table`; type `Badge`s; paging through `Pager` (the "1–20 of 214" summary text unchanged); companies `Table data-testid="companies-table"`, status badges, `ActionIcon` + `Tooltip` with today's `aria-label`s, reset keeps `window.confirm`; block dialog through `Dialog` (red confirm, `loading`); `PlatformUnlock` like the two-factor sign-in card (label "Code", same button names).
- [ ] **Step 3:** Run both files → PASS. Gate. Commit `feat(web): platform page on Mantine`.

### Task 24: Platform admin B – company invitations and all users

**Notes board:** `ImplPlatform.dc.html` sections 1 (Company invitations row), 2, 3; look: `PlatformUsers`, `PlatformDeleteUserDialog`.
**Files:** Modify `apps/web/src/pages/platform/CompanyInvites.tsx`, `AllUsers.tsx`, `theme/tokens.css` (remaining "Platform:" blocks). Test: `apps/web/test/PlatformPage.test.tsx:476,548-626`.

- [ ] **Step 1:** These tests use roles, names, texts and `closest("tr")`. Check the paging assertions near line 548 against `Pager` (buttons named by page number, "Previous page"/"Next page") and adjust only names. Run → note failures.
- [ ] **Step 2:** Migrate per the notes tables: "Invite a company" `Button`, `Table`, status `Badge`s (Invited blue + "until {date}", Not sent yellow, Expired gray, Joined green, Cancelled gray), Resend/Cancel `ActionIcon`s with today's `aria-label`s, `InviteCompanyDialog` fields; All users: search, `aria-pressed` filter pills with counts, user cell `Avatar`, company pills, status `Badge`s, action `ActionIcon`s ("Block user", "Unblock user", "Reset 2FA", "Delete user"), `Pager`, delete dialog (companies as gray pills, consequence in `Alert color="red"`, "Type the email to confirm" `TextInput`, red button disabled until it matches). All users stays a section of this page.
- [ ] **Step 3:** Run → PASS. Gate. Commit `feat(web): platform users and company invitations on Mantine`.

### Task 25: Clean-up – remove the legacy stylesheet

**Files:** Delete `apps/web/src/theme/tokens.css`; Modify `apps/web/src/theme/layers.css`, `theme/palette.ts`, `theme/BrandScope.tsx`, `main.tsx`, `apps/web/package.json` (drop `@fontsource/roboto-mono` only if no CSS uses Roboto Mono), `ui/Icon.tsx` CSS if it lived in tokens; Create `apps/web/src/theme/base.css` (what must stay global). Test: `apps/web/test/palette.test.ts`.

- [ ] **Step 1:** List what is left: for every class selector in `tokens.css`, `grep -rn` it in `apps/web/src --include=*.tsx` (script it in the shell; do not commit the script). Classes still used mean a page was missed – migrate that markup now (small) or stop and report (large).
- [ ] **Step 2:** Move the still-needed global rules to `theme/base.css` (unlayered, imported from `layers.css`): `html.lg` larger-text rules for the test page, `.vh` visually-hidden helper if still used, `.ic` icon sizing, `:root` brand-independent variables still referenced (`--viz-*`, `--tl-*` if not already next to their components). Delete `tokens.css`, its import and the `legacy` layer name.
- [ ] **Step 3:** `palette.ts`: reduce `PaletteKey` to the keys still referenced in CSS/TS (`grep -rn "var(--" apps/web/src` – expected `hero1`, `hero2`, `ter`, `terc`, `onterc`, plus whatever `pdf.ts` reads from `palette()`); `applyBrand`/`useBrand` stay only as the writer of those variables inside `BrandScope`; remove the `main.tsx` call if `BrandScope`-less pages (sign-in, legal, platform unlock) no longer read them, otherwise keep it. Update `palette.test.ts` to the reduced key set.
- [ ] **Step 4:** Gate incl. `node scripts/candidate-bundle.mjs --check` (print the final number in the commit body). `grep -rn "className=\"[^\"]*\\b\\(btn\\|card\\|tf\\|chip\\|st\\)\\b" apps/web/src --include=*.tsx` (excluding `site/`, `landing/`, `legal/`) is empty.
- [ ] **Step 5:** Commit `chore(web): remove the legacy stylesheet`.

### Task 26: Visual check

**Files:** Create `apps/e2e/playwright.visual.config.ts` (`testDir: "visual"`, same `webServer` and base URL as `playwright.config.ts`, not part of `pnpm e2e`), `apps/e2e/visual/shots.spec.ts`.

- [ ] **Step 1:** Write `shots.spec.ts`: sign up an owner (helpers and fixtures as `journey.spec.ts`; `*.example` addresses), create a project from `examples/backend-developer-screening.json`, invite two candidates (one at a set time), submit one attempt. Then for each **category page** – candidate invitation, waiting, test, thank-you, link state; sign in, sign up, choose organization, reset; 2FA setup dialog; projects list, project page (each tab, calendar shown), upload check, invite dialog; candidates page; evaluation; dashboard, members, settings (Security and Danger area open); platform (skip when the e2e server has no platform admin) – take a full-page screenshot at widths **1440** and **390**, in **light** and **dark** (`page.emulateMedia({ colorScheme })`), to `apps/e2e/test-results/visual/<category>-<page>-<width>-<scheme>.png`.
- [ ] **Step 2:** Run `PATH=$HOME/.local/bin:$PATH pnpm -s build && pnpm --dir apps/e2e exec playwright test -c playwright.visual.config.ts`. Expected: all shots written, no console errors.
- [ ] **Step 3:** Compare each shot with its board in `docs/design/2026-12-12-mantine-canvas/` (open the `.dc.html` in a browser, or read its markup): layout, radius, pill buttons, Inter, badge colours, spacing, the brand colour as primary (repeat the candidate and one workspace page with the organization's brand set to `#ffd43b`), the Vettora logo only where allowed, the company-logo slot. In dark: text contrast, borders visible, no white flashes, timeline colours. At 390: no sideways scroll, bottom rail, agenda instead of the month grid.
- [ ] **Step 4:** Write the differences as a list (board, page, what differs, severity) in the task report to the controller; fix the ones that are plain mistakes (wrong colour/radius/spacing) in this task, re-run the Gate, and leave anything that needs a decision to the controller.
- [ ] **Step 5:** Commit `test(e2e): visual check screenshots` (config and spec only; screenshots are not committed).
