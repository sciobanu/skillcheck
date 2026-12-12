# Vettora – migration to the Mantine design system

Date: 2026-12-12 · Status: proposal for the owner's review · Design canvas: "Vettora – new design system (Mantine)" (Claude Design)

## Intent

The owner asked for "a better, nicer, modern design system all over the app": rounder controls, a real calendar,
MIT-licensed and widely used. Today every control is hand-written CSS in `apps/web/src/theme/tokens.css`
(about 450 rules, Material-like look) plus a handful of home-made components (`ui/Dialog`, `ui/MenuButton`,
`ui/Toast`, …). Date and time fields are native inputs; the Candidates-tab calendar would have to be built by hand.

Success: every page of the app (workspace, sign-in, candidate pages, platform admin) uses Mantine components
and one theme; the look matches the canvas; nothing a user can do today stops working; all tests stay green.

## Goals

- One theme (`apps/web/src/theme/mantine.ts`) that every page uses: Inter, rounder radius scale, the Mantine
  state colours for statuses.
- The **company brand colour stays the primary colour of the whole app**, as today (`useBrand` in `AppShell`,
  `TakePage`, `TestPage`, `PreviewPage`): workspace and candidate pages.
- The **light/dark colour scheme keeps following the device**, as today.
- Mantine components replace the home-made ones: Modal, Menu, Select (searchable), MultiSelect,
  DateTimePicker / DatePickerInput, notifications, Accordion, Tabs, Table, Dropzone, PinInput, month calendar.
- Page-by-page rollout: each step ships to production on its own and leaves the app consistent enough to use.
- At the end `tokens.css` is gone (only the chart and figure rules that Mantine has no equivalent for stay, moved
  next to their components).

## Non-goals

- New features. Texts stay as they are, except the few proposals listed per page on the canvas, each marked
  as a proposal and needing the owner's yes.
- The marketing site (`vettora.app`, `src/site`, `pages/landing`): separate build with its own CSS; not touched.
- The candidate figures (`ui/Figure`, `.fig-*` SVG from the engine) and the PDF export (`jspdf`): their drawing
  stays; only the colours they read from CSS variables are mapped to the new theme.
- Email templates: optional last step (colours and button radius only, email-safe HTML).

## Anti-goals (would make it a failure even if it "works")

- Pages that lose the company's colour, or a Vettora logo in the company-logo slot.
- A candidate page that gets heavier enough to slow the test on a weak phone: the candidate bundle may grow by
  at most ~60 kB gzipped (measure before/after).
- Text contrast under 4.5:1 in either colour scheme (Mantine's default dimmed grey fails on white: use gray.7).
- Losing keyboard and screen-reader behaviour that exists today (radio answers with 1–9 keys, focus order,
  labels, live regions, the locked submit spinner).

## Approaches considered

1. **Mantine 9 + React 19 (chosen).** Mantine 9.9.1 (MIT) needs React 19.2; the app runs React 18.3. A small,
   separate step upgrades React first (react-router 7, TanStack Query 5, Testing Library 16 support 19).
   Gives the maintained line and `@mantine/schedule` (month calendar with events) for the Candidates tab.
2. **Mantine 8.3 on React 18.** No React upgrade, but 8 is the outgoing line, has no schedule package, and the
   React + Mantine upgrade would come later anyway: two migrations instead of one.
3. **shadcn/ui (Radix + Tailwind).** Code copied into the repo, Tailwind added; the biggest change of tooling and
   the most code to own.
4. **Restyle our own tokens.** Cheapest, but no calendar, date-time picker, searchable select or combobox:
   these would still be hand-built.

## Decisions

- **Packages:** `@mantine/core`, `@mantine/hooks`, `@mantine/dates` + `dayjs`, `@mantine/notifications`,
  `@mantine/dropzone`, `@mantine/schedule`, all 9.x; build: `postcss-preset-mantine`, `postcss-simple-vars`;
  font `@fontsource-variable/inter` (self-hosted, like Roboto today). Icons stay Lucide.
- **CSS coexistence:** import Mantine's layered CSS (`@mantine/core/styles.layer.css` etc.) and wrap
  `tokens.css` in `@layer legacy`, declared first (`@layer legacy, mantine;`). Mantine rules then always beat the
  old global element rules (`table`, `th, td`, `h1–h3`, `dialog`, `*`), while old pages keep their look.
- **Theme** (values on the canvas, Foundation page): primary colour `brand`, 10 shades generated from the
  company colour; the canvas draws workspace pages with Vettora violet (#4430f4) as the example brand and
  candidate pages with the default blue; `primaryShade {light: 6, dark: 4}` or darker when needed for contrast, radius xs 4 / sm 8 / md 12 / lg 16 / xl 32, `defaultRadius: "md"`,
  buttons and badges pill, Paper `lg` with border, inputs size md (42 px), dimmed text gray.7, Inter.
  Status colours: Not started gray · Scheduled / Waiting for start yellow · In progress blue · Submitted grape ·
  Expired red · Advance green · Hold orange · Reject red.
- **Colour scheme:** `MantineProvider defaultColorScheme="auto"`, `ColorSchemeScript` in `index.html`; no toggle
  (none today).
- **Company brand as primary:** `theme/palette.ts` gets `brandTuple(hex): MantineColorsTuple` (10 shades from
  the existing OKLCH ramp). `<BrandScope brand>` (nested `MantineProvider`, inherits the root theme, sets
  `colors.brand` and `primaryColor: "brand"`) wraps the app shell with the current organization's colour and
  the candidate routes with the project's company colour, exactly where `useBrand` runs today; the
  `--hero1/--hero2` gradient stays. `applyBrand/useBrand` is kept until the last legacy page is gone.
- **Default brand** (an organization that never picked a colour, and the sign-in pages): Vettora violet
  #4430f4 instead of today's blue #0b57d0 (proposal, owner to confirm). Vettora's own pages (sign-in, legal,
  platform admin) use the default.
- **App shell:** keep the information architecture (left rail Projects · Candidates · Members · Settings, top bar
  with company logo slot and profile menu) on Mantine `AppShell`; the Vettora logo stays on every page, on
  candidate pages only in "Powered by Vettora".
- **Shared parts first:** `ui/Dialog` → `Modal`, `ui/ConfirmDialog` → `Modal` + two Buttons (keeps its `go`
  and danger variants), `ui/MenuButton` → `Menu`, `ui/Toast` → Mantine `Notification` look (the
  `<Toast message>` component API, its 6 s timer that pauses on hover/focus and its live region stay, so
  callers don't change), details folds → `Accordion`.
- **Tests:** keep queries by role/label. Tests that check our classes (`.st`, `.on`, `.toast`, `.uc-step`,
  `.evlist`, `.brandmark`, `footer.powered`, …: about 30 places) are moved to roles, labels or `data-testid`
  in the step that changes that markup, never all at once. Mantine needs `window.matchMedia` and
  `ResizeObserver` in jsdom: add both stubs to `apps/web/test/setup.ts`; wrap renders in a `renderWithTheme`
  helper.

## Rollout (each step = one commit set that is tested, deployed and usable)

0. React 19.2 upgrade (no visual change).
1. Foundation: packages, theme, providers, layered CSS, font, test helpers; component sheet route for review
   is not needed – the canvas is the reference. No visual change yet except the font.
2. Shared parts: Modal, ConfirmDialog, Menu, notifications, Accordion folds.
3. Candidate pages: invitation (Intro, Waiting, Hero), test page, submitting, thank-you, link states, legal,
   preview – with the company-brand provider.
4. Sign-in & account: sign in, sign up, choose organization, verify, confirm email, reset, join; two-factor.
5. Projects: list, new project, project page and tabs, states, assessment upload (Dropzone), upload check, AI guide.
6. Candidates & invitations: Candidates page, project Candidates tab with the month calendar, invite dialogs,
   start later, change start.
7. Evaluations: list, detail, charts restyle, timeline, decision.
8. Organization: dashboard, members, invite member, settings (incl. brand ColorInput, Security, Danger area).
9. Platform admin: platform, users, dialogs.
10. Clean-up: delete unused `tokens.css` rules and the `legacy` layer; optional email restyle.

The per-page part-by-part mapping (today's component → Mantine component), behaviour proposals and affected
tests are on the canvas, one "How to implement" board per category. The executable plan is
`docs/superpowers/plans/2026-12-12-mantine-migration.md`.

## Owner decisions taken on the canvas (2026-12-12)

- The start option "Now" is renamed **"Anytime"** (hint unchanged). Text change in `StartOptions.tsx` and tests.
- **"Attach calendar invite to email"**: a checkbox under "At a set time" (ticked by default, only for a set
  time). The invitation email then carries a calendar event (.ics via nodemailer `icalEvent` over the existing
  SMTP): start = opening time, title = project name. API: `start: {mode: "at", at, calendarInvite: boolean}`.
  This is a feature, not a look change: it ships as its own step after step 6. Open: should "Change start"
  send an updated event?

## Owner answers (2026-12-12, second round)

1. Default brand = Vettora violet #4430f4 (organizations without a colour, sign-in, platform). Yes.
2. Font: Inter (owner left it to the designer: clearer at small sizes in tables and badges, matches the
   rounder controls).
3. Buttons: pill.
4. Invite dialog: candidate picker with pills, folded "Add a new candidate", button "Invite N". Yes.
5. Calendar on the Candidates tab: designed and built as part of the migration (step 6), with
   `@mantine/schedule`. All designs must match the current version of the app.
- Calendar invite on Change start: no new email (keeps today's rule that changing the start sends nothing).

## Design rulings after the fidelity pass (designer's calls, 2026-12-12)

Rule: where the boards' notes left a look question open, keep what the app does today unless an owner decision
above says otherwise. Concretely:
- Tabs text only; dialogs keep no close X (dismiss with Cancel/Escape as today); 2FA app code stays one text field
  (no PinInput); password fields get no show/hide eye; Security card stays folded; All users stays a section of
  the Platform page; referral block, usage ring and emails keep today's look (emails optional, non-goal).
- Archived badge grey outline; Evaluation decision = SegmentedControl with coloured labels; timeline keeps its
  fixed colours; loading = Mantine `Loader`/`Button loading` in place of plain "Loading…"/hourglass.
- A brand colour too light for white text uses its darker shade automatically (`readableShade`).
- Preview with no assessment keeps today's layout.
- Calendar: status chip counts follow the picked day; past set-time openings are not shown (no new field);
  invite date = `InvitationView.sentAt`; "opens" events only while the invitation is `scheduled`; a cell shows
  up to 3 events then "+N more" (popover); below ~700 px a week agenda replaces the grid. If
  `@mantine/schedule` cannot render custom chips, use `@mantine/dates` `Calendar` with `renderDay`.
- The canvas (`docs/design/2026-12-12-mantine-canvas/`, 68 boards) is the visual source of truth; every
  `Impl*.dc.html` board lists source files, mapping and tests per category.

## Left to the builder

Exact component props beyond those named, file splits inside a page, the shade values of the generated brand
tuple (must pass contrast), and the order of pages inside one step.

## Open questions for the owner

1. Font: Inter (canvas) or keep Roboto?
2. Pill buttons (canvas) or rounded rectangles?
3. Default brand colour (no colour picked, sign-in, platform): Vettora violet (canvas) or keep today's blue?
4. Candidate practice answers in two columns (canvas) or one?
5. Invite dialog: candidate picker with pills and folded "Add a new candidate" (canvas), and "Invite 2" on the
   button?
