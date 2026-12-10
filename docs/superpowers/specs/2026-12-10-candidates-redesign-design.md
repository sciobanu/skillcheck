# Candidates page redesign, Lucide icons and profile menu

Owner's request (2026-12-10): the Candidates page is chaotic, its status dropdown looks dated; add "copy the invitation link" on the candidate line; Sign out belongs under the profile; use another icon set for the menu; replace Import CSV with Download CSV. After seeing the mockup (`.superpowers/brainstorm/…/candidates-redesign.html`) the owner chose **Lucide** and asked to apply it to the whole project.

## Goals
- One icon set everywhere: Lucide (`lucide-react`), bundled with the app. The Material Symbols font and its Google Fonts request are removed (Roboto stays).
- A profile menu in the top bar: initials + name button opening a menu with name and email, the user's organizations (switch), and **Sign out**. The old "Sign out" link and the separate organization dropdown go away.
- Filter dropdowns become a styled menu button ("Status: All ▾") with a popover list (check mark on the chosen value, counts where useful). Form dropdowns keep the native control with the new rounded style.
- Candidates page as in the mockup:
  - header: title + subtitle; right: **Download CSV**, **New candidate** (filled), **⋮** with "Delete by email…";
  - toolbar row: search field with icon, status filter button, monthly usage as text + thin bar on the right;
  - table in a card: Candidate (initials avatar, name over email), Status pill (colour per status), Project (one chip per invitation; "Invite" button when not invited), Extra time, Actions: **copy invitation link** (icon button, tooltip "Copy invitation link", toast "Invitation link copied") shown when the candidate has a working invitation — invited or in progress, not expired or submitted; with two or more such invitations it opens a small menu to pick the project — and **⋮** with Invite to another project, Resend invitation, Edit, Delete (plus per-invitation Cancel / Allow retake where they apply today).
- **Download CSV** exports the candidates currently shown (search + filter applied): Name, Email, Status, Projects, Extra time; file `candidates-YYYY-MM-DD.csv`; formula guard on typed text only (as the evaluations export).
- Import CSV is removed: button, dialog and the `POST /api/candidates/import` route with its tests.

## Non-goals
- No layout change to other pages beyond icons and dropdown style.
- No self-hosting of Roboto (later, with the legal pages).

## Approaches
1. A shared `<Icon name>` component mapping today's icon names to Lucide components (chosen): pages keep their calls, one file owns the mapping, the local copies and raw `.ms` spans are replaced by it.
2. Import Lucide components directly in every file: more churn, no benefit now.

## Left to the builder
Exact Lucide icon per name; popover/menu component internals (keyboard: arrows, Escape, focus return); colour values for status pills from the existing tokens.
