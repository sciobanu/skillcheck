# Mantine migration – plan and progress

Updated: 2026-12-12, finished. All five stages are done; branch `r1-p31-mantine` is pushed and deployed (c5f57f6).

Related: spec `docs/superpowers/specs/2026-12-12-mantine-design-system-design.md` · detailed plan
`docs/superpowers/plans/2026-12-12-mantine-migration.md` · canvas copy `docs/design/2026-12-12-mantine-canvas/` ·
canvas "Vettora – new design system (Mantine)" (Claude Design).

## Stages

| # | Stage | What happens | Status |
|---|---|---|---|
| 1 | Design check + calendar designs | Six helpers compare every board with the current code and correct it; the calendar is fully drawn; the canvas is assembled, published and copied into the repo | **Done** – 68 boards (10 new state boards + calendar), published and in the repo |
| 2 | Implementation plan | Fable rewrites the plan from the spec, the per-page notes and the owner's answers | **Done** – 27 tasks (0–26) in `2026-12-12-mantine-migration.md` |
| 3 | Build on a new branch | Branch `r1-p31-mantine`; one helper builds each step, a reviewer checks it before the next | **Done** – 27 tasks, each reviewed; Task 26 visual check fixed 10 defects found in real screenshots |
| 4 | Independent review | A fresh reviewer reads the whole branch; Fable confirms or rejects each finding; confirmed ones are fixed | **Done** – 0 critical, 2 important, 6 minor; Fable confirmed 7 (and widened the contrast finding), deferred 2, rejected 1; 9 fix commits, re-reviewed |
| 5 | Ship | Type check, all tests, end-to-end tests, build; leak scan; commit, push, deploy, health check | **Done** – web 583, api 499, e2e 12, build, candidate bundle 241.8 kB (budget 253.4); leak scan clean; pushed; deployed, migrations applied, health OK |

## Build steps (stage 3)

The authoritative task list is in `2026-12-12-mantine-migration.md` (Tasks 0–26); the table below was the draft.

| Step | Scope | Main tests touched | Status |
|---|---|---|---|
| 0 | React 18.3 → 19.2 | typecheck, all | Done |
| 1 | Foundation: Mantine 9 packages, theme (violet default, Inter, pill buttons, radius scale), providers, automatic light/dark, CSS layers, test helpers | new `theme.test.ts` | Done |
| 2 | Company colour as the Mantine primary (`brandTuple`, `BrandScope`, contrast guard) | `palette.test.ts` | Done |
| 3 | Shared parts: Dialog → Modal, ConfirmDialog, Menu, Toast, folds | `MenuButton`, `Toast`, new `Dialog` test | Done |
| 4 | App shell: rail, top bar, profile menu, confirm-email screen | `AppShell.test.tsx` | Done |
| 5 | Candidate pages: invitation, waiting, test, submitting, thank-you, link states, legal, preview | `TakePage`, `TestPage`, `Hero`, `Figure`, legal; e2e `journey`, `figures` | Done |
| 6 | Sign-in & account | `SignIn`, `SignUp`, `AuthCard`, `ChooseWorkspace`, `Verify`; e2e `auth` | Done |
| 7 | Two-factor (six-box code, switch) | `TwoFactor`; e2e `two-factor` | Done |
| 8 | Projects: list, new project, project page and tabs, states, upload drop zone, upload check, AI guide | `ProjectsPage`, `AllProjects`, `ProjectPage`; e2e `project-states`, `assessment-guide` | Done |
| 9 | Candidates & invitations: chip picker, "Invite N", "Anytime", date pickers, Start buttons | `CandidatesPage`, `ProjectCandidates`; e2e `journey`, `members` | Done |
| 9a | Month calendar on the project Candidates tab (`@mantine/schedule`, day filter, narrow-screen list) | new calendar tests | Done |
| 9b | Calendar invite (.ics) on set-time invitations: API, email, checkbox | `invitation-start.test.ts` | Done |
| 10 | Evaluations: detail, charts, timeline, decision | `EvaluationPage`, `EvaluationCharts`, `EvaluationsTab` | Done |
| 11 | Organization: dashboard, members, invite member, settings (brand colour, Security, Danger area) | `DashboardPage`, `MembersPage`, `SettingsPage` | Done |
| 12 | Platform admin: platform, users, dialogs | `PlatformPage`, `PlatformUnlock` | Done |
| 13 | Clean-up: remove old stylesheet rules and the legacy layer | full light/dark sweep | Done |

## Owner decisions

| Question | Decision |
|---|---|
| Default colour | Vettora violet #4430f4 |
| Font | Inter |
| Buttons | Pill |
| Invite dialog | Chip picker, folded "Add a new candidate", "Invite N" |
| Calendar | Designed and built now |
| Start options | "Anytime", "At a set time" (+ "Attach calendar invite to email"), "Manual start" (default) |
| Calendar invite on Change start | No new email (as today) |

## Done

- First canvas: 58 boards in 9 categories, implementation notes per category.
- Spec, draft plan and canvas copy on branch `r1-p30-mantine-plan` (commit 36ae8a5, pushed).
