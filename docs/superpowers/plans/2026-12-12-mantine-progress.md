# Mantine migration – plan and progress

Updated: 2026-12-12. The build-step list is the current draft; Fable (the most capable model) rewrites the
detailed plan in stage 2, so step names may change.

Related: spec `docs/superpowers/specs/2026-12-12-mantine-design-system-design.md` · detailed plan
`docs/superpowers/plans/2026-12-12-mantine-migration.md` · canvas copy `docs/design/2026-12-12-mantine-canvas/` ·
canvas "Vettora – new design system (Mantine)" (Claude Design).

## Stages

| # | Stage | What happens | Status |
|---|---|---|---|
| 1 | Design check + calendar designs | Six helpers compare every board with the current code and correct it; the calendar is fully drawn; the canvas is assembled, published and copied into the repo | **Done** – 68 boards (10 new state boards + calendar), published and in the repo |
| 2 | Implementation plan | Fable rewrites the plan from the spec, the per-page notes and the owner's answers | **Done** – 27 tasks (0–26) in `2026-12-12-mantine-migration.md` |
| 3 | Build on a new branch | Branch `r1-p31-mantine`; one helper builds each step, a reviewer checks it before the next | **Running** |
| 4 | Independent review | A fresh reviewer reads the whole branch; Fable confirms or rejects each finding; confirmed ones are fixed | Waiting on 3 |
| 5 | Ship | Type check, all tests, end-to-end tests, build; leak scan; commit, push, deploy, health check | Waiting on 4 |

## Build steps (stage 3)

The authoritative task list is in `2026-12-12-mantine-migration.md` (Tasks 0–26); the table below was the draft.

| Step | Scope | Main tests touched | Status |
|---|---|---|---|
| 0 | React 18.3 → 19.2 | typecheck, all | Pending |
| 1 | Foundation: Mantine 9 packages, theme (violet default, Inter, pill buttons, radius scale), providers, automatic light/dark, CSS layers, test helpers | new `theme.test.ts` | Pending |
| 2 | Company colour as the Mantine primary (`brandTuple`, `BrandScope`, contrast guard) | `palette.test.ts` | Pending |
| 3 | Shared parts: Dialog → Modal, ConfirmDialog, Menu, Toast, folds | `MenuButton`, `Toast`, new `Dialog` test | Pending |
| 4 | App shell: rail, top bar, profile menu, confirm-email screen | `AppShell.test.tsx` | Pending |
| 5 | Candidate pages: invitation, waiting, test, submitting, thank-you, link states, legal, preview | `TakePage`, `TestPage`, `Hero`, `Figure`, legal; e2e `journey`, `figures` | Pending |
| 6 | Sign-in & account | `SignIn`, `SignUp`, `AuthCard`, `ChooseWorkspace`, `Verify`; e2e `auth` | Pending |
| 7 | Two-factor (six-box code, switch) | `TwoFactor`; e2e `two-factor` | Pending |
| 8 | Projects: list, new project, project page and tabs, states, upload drop zone, upload check, AI guide | `ProjectsPage`, `AllProjects`, `ProjectPage`; e2e `project-states`, `assessment-guide` | Pending |
| 9 | Candidates & invitations: chip picker, "Invite N", "Anytime", date pickers, Start buttons | `CandidatesPage`, `ProjectCandidates`; e2e `journey`, `members` | Pending |
| 9a | Month calendar on the project Candidates tab (`@mantine/schedule`, day filter, narrow-screen list) | new calendar tests | Pending |
| 9b | Calendar invite (.ics) on set-time invitations: API, email, checkbox | `invitation-start.test.ts` | Pending |
| 10 | Evaluations: detail, charts, timeline, decision | `EvaluationPage`, `EvaluationCharts`, `EvaluationsTab` | Pending |
| 11 | Organization: dashboard, members, invite member, settings (brand colour, Security, Danger area) | `DashboardPage`, `MembersPage`, `SettingsPage` | Pending |
| 12 | Platform admin: platform, users, dialogs | `PlatformPage`, `PlatformUnlock` | Pending |
| 13 | Clean-up: remove old stylesheet rules and the legacy layer | full light/dark sweep | Pending |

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
