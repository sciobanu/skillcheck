# Vettora — ideas and todo

Ideas, not commitments. Each item gets a short design before it is built.
Today a project has: name, description, welcome text, link validity in days (default 14), the assessment file, and an "archived" flag. No dates, no status, no client company.

## 1. Project lifecycle (owner's ideas)

- [ ] **Project status: Draft → Active → Paused → Closed.**
  - **Draft:** assessment uploaded or being edited; candidates can't be invited yet (Preview works).
  - **Active:** invitations can be sent and tests taken.
  - **Paused:** no new invitations; open links show "This assessment is paused, the hiring team will contact you"; the clock of a started test is not affected (finish or block? decide).
  - **Closed:** no new invitations, open links stop working, results stay readable; can be reopened.
  - Replaces today's "archived" flag (Closed + hidden = archived).
- [ ] **Actions on the project page:** Start, Pause, Resume, Close, Reopen, with a confirmation that says what happens to open invitations.
- [ ] **Projects page grouped into sections:** Active, Paused, Draft (pending), Closed (collapsed by default), with counts. A filter or tabs on narrow screens.
- [ ] **Dates on projects:**
  - created, started, closed (set automatically);
  - optional planned start and end date (the hiring window);
  - optional deadline for candidates: invitation links never outlive it (today links expire N days after sending).
- [ ] **Automatic transitions (optional):** start on the planned start date, close on the end date, with an email to the owner a few days before closing.
- [ ] **Client company on projects (optional):** for agencies hiring for several clients.
  - A company name (and logo?) per project, shown in the project list and filters, in the CSV and the PDF report.
  - Decide: does the candidate see the client's name and logo (the brand on the test pages), or always the agency's?
  - Later: a small "Companies" list to reuse names, and filtering Candidates by company.

## 2. More ideas

### Projects
- [ ] Duplicate a project (same assessment and settings, new dates), handy for the next hiring round.
- [ ] A short project summary card: invited, started, submitted, to review, advanced, with days left until the end date.
- [ ] Project owner / responsible member, shown on the card; notifications go to them.
- [ ] Tags or a job reference (e.g. a requisition number) per project.

### Candidates and invitations
- [ ] Bulk actions on the Candidates page: select rows → invite to a project, resend, delete.
- [ ] Reminder email to candidates who haven't started, N days before the link expires (once).
- [ ] Extend a link's expiry without sending a new invitation.
- [ ] Candidate notes and a simple timeline (invited, opened, started, submitted, decided).
- [ ] Filter Candidates by project and by company, not only by status.

### Evaluations
- [ ] Compare candidates side by side within a project (scores per section).
- [ ] Shortlist view: candidates above the pass mark, sorted by score.
- [ ] Decision emails (advance / reject) from templates, sent by the reviewer, optional.

### Assessments
- [ ] Images in questions (charts, screenshots): needs an image field in the file format, the test page and the PDF.
- [ ] A small library of reusable sections across projects.

### Workspace
- [ ] Activity log per project (who started, paused, closed, invited).
- [ ] Dashboard on the home page: active projects, tests to review, links expiring this week.

### Already known, from the redesign
- [ ] When an email fails to send (e.g. member invite), the app answers with a raw 500; show a clear message ("The invitation was saved but the email could not be sent; try Resend") instead.
- [ ] After 2026-12-17 (7 days after member invitations moved to `member_invitations` on 2026-12-10, all old links expired): remove the legacy `email_tokens` `member_invite` path from `liveInvite` in apps/api/src/workspaces/service.ts (accept and join preview), and the `member_invite` purpose.
- [ ] Microsoft 365 client secret for email expires after 24 months (created 2026-12-10): renew it before 2028-12 (Entra › App registrations › Vettora Email Service › Certificates & secrets), add the new value to skillcheck-ms-client-secret, redeploy.
- [ ] Candidates table on phones: too many columns at ~375 px; hide Extra time or stack rows.
- [ ] Menus: Tab key should move focus on from the button; typeahead in long menus.
- [ ] "Invite" opens a dialog titled "Edit candidate": give it its own title.
- [ ] After 2026-12-17: drop projects.archived (kept for the deploy window); the same migration runs UPDATE projects SET status = 'ready' WHERE status = 'draft' AND assessment IS NOT NULL, for projects the old revision created during the deploy.
  Post-deploy drift checks (both should return no rows):
  `SELECT id FROM projects WHERE status = 'draft' AND assessment IS NOT NULL;`
  `SELECT id, status, archived FROM projects WHERE archived <> (status IN ('suspended','archived','deleted'));`

## Open questions for the lifecycle
1. When a project is paused, can a candidate who already started finish their test?
2. Closing: do unfinished invitations expire at once, or at their own expiry date?
3. Can a Closed project be reopened, and do expired links come back?
4. Does the free plan's monthly limit count per project or per workspace (today: per workspace)?
5. Client company: shown to candidates or internal only?
