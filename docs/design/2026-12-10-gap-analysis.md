# Vettora design canvas vs code — gap analysis

Branch `r1-p5-review`. Read-only analysis, 2026-12-10. Owner decisions are recorded in the plan `docs/superpowers/plans/2026-12-10-vettora-design-rollout.md`, which overrides the recommendations below where they differ.
Sources: the 20 artboards in `docs/design/2026-12-10-canvas/*.dc.html`, `apps/web/src/App.tsx` routes and pages, `apps/api/src/**`, `apps/api/src/db/schema.ts` + `rls.sql`, spec `docs/superpowers/specs/2026-12-09-skillcheck-saas-design.md`, `README.md`.

Legend: **V** = visual/layout only; **F#** = functional change (numbered across the document, 17 in total); **C#** = contradiction or decision needed.

---

## 0. Data-model facts checked (baseline for everything below)

| Question | What the code does today |
|---|---|
| Admin role | None. `memberships` has `is_owner boolean` (unique partial index `memberships_one_owner`) and `notify_submissions`. `/api/me` and `/api/members` expose only `isOwner`. Spec 5.1: "Every member is an admin"; spec section 3 non-goals: "Separate reviewer or read-only roles". |
| Who may invite members | **Any member** with a verified email (`POST /api/members/invite`, `requireMember` + `emailVerifiedAt` check in `workspaces/service.ts inviteMember`), rate-limited per user (`INVITE_RATE_LIMIT_PER_HOUR`). |
| Owner-only today | Remove *another* member, hand over ownership (`transferOwnership`), change settings (brand, logo, privacy notice, retention: `workspaces/settings.ts` throws "Only the owner can do this."), delete workspace, erase-for-blocked-owner. Any member can leave, invite members, and do everything on projects, candidates and evaluations (including GDPR erase by email). |
| Pending invitations | Only rows in `email_tokens` (`purpose = 'member_invite'`, `email`, `workspace_id`, `invited_by`, `expires_at`, `used_at`). **No `created_at`, no role, no "sent" state.** The id is the **SHA-256 of the raw token**, so a link can never be shown again after the email. `email_tokens` has **no RLS** (it is not in `rls.sql`). No list endpoint, no resend, no cancel. Several invitations to the same email can be pending at once. Expired/used rows are never purged (only on workspace delete). |
| Invite TTL | `MEMBER_INVITE_TTL_MS` = 7 days (`apps/api/src/auth/tokens.ts`); email text says "This invitation works for 7 days." |
| Invite email failure | `inviteMember` inserts the token **before** `mailer.send`, outside a transaction. On a send failure `MailError` propagates; the error handler turns it into **500 "Internal error"** (logged as unhandled). The token row stays valid for 7 days but nobody has the link. Web shows "Internal error" above the form. Contrast: candidate invitations (`candidates/invitations.ts deliver`) catch the failure, log codes only, and leave the invitation in a visible "not sent" state that can be resent. |
| Joined date | Available: `memberships.created_at` (not returned by `listMembers`). |
| Invited by | Available: `email_tokens.invited_by` (not exposed). |
| Candidate-link pattern | Candidate links are HMAC-signed (`candidates/links.ts`), so they can be re-derived and copied at any time; revocation is by row state. A good template for member invitation links. |
| Platform statuses | `workspaces.status` already holds `active` / `blocked` / `deleted`; platform API has reset, block, unblock. |

---

## 1. Auth pages (SignIn, SignUp, Choose, Verify, Reset, Join)

Routes: `/signin`, `/signup`, `/choose`, `/verify`, `/reset` + `/reset/confirm`, `/join` — all wrapped in `pages/AuthCard.tsx`.

**V (all six)**
- Two-panel layout: dark navy brand panel (hero copy from `Landing.tsx`: pill "Free during early access", "Timed skill assessments *for the people you hire.*", the paragraph, three bullets "The server keeps the time / Every answer saved as it's given / Privacy notice and consent", fine print "No card needed. Up to 25 candidates a month…") and the form card on the right. Change is in `AuthCard` only; reuse `landing.css` tokens (navy, `#7a35f0 → #087cfa` gradient) for the primary button.
- Vettora mark (`/brand/vettora-icon.svg`) replaces `<Icon name="fact_check">` in `AuthCard`.
- SignIn: links split into "Forgot your password?" (above the button) and "New to Vettora? Create an account" (below); today they are one line.
- Choose: rows get an initials avatar ("NH") and the role as subtitle ("Owner · last used").
- Reset: one artboard shows both steps; the code keeps two routes. Fine.
- Copy is otherwise identical to the code (SignUp DPA checkbox, "At least 10 characters.", Verify "Your email is verified." + Continue, Join "Create your account to accept the invitation.").

**Functional**
- Choose shows "Admin" once roles exist → covered by **F1** (`/api/me` must return the role).
- **F13 (optional)** Join shows nothing about *which* organization, *who* invited, the *role* or the *email*. Showing "Dana Whitfield invited you to Northwind Hiring as a Member" needs a non-consuming `GET /api/members/invitations/preview?token=` (today `peekEmailToken` is only used inside `acceptInvite`).

**Contradictions / decisions**
- **C1** Join omits the invitee's email and the organization name. The account email is fixed by the invitation; a person with two addresses cannot tell which one this is for. *Decision:* (a) keep as designed; (b) show org, inviter, role and read-only email (needs F13) — **recommended**; (c) show only org name.
- **C2** Only happy states are drawn: Join for an existing account ("Sign in as … to accept"), wrong account (403), expired link; Verify "Verifying…"/expired; Reset errors. *Decision:* (a) keep today's messages inside the new card — **recommended**; (b) design them first.
- **C3** Marketing panel on Join/Reset/Verify: the invitee is not signing up a company, yet sees "No card needed. Up to 25 candidates a month". Also 25 is only the default (`workspaces.monthly_cap`, the platform admin can raise it). *Decision:* (a) same panel everywhere (owner's fixed decision; fine) — **recommended**; (b) a neutral panel for Join/Reset/Verify.

---

## 2. Main — Members page with Invitations section (`/app/members`, `pages/Members.tsx`)

**V**
- Page header with subtitle "People who can manage projects and candidates in Northwind Hiring." and an "Invite member" button (opens a dialog) instead of the inline "Invite a colleague" card.
- Members table: avatar + name + "(you)", email under the name, Role pill (Owner/Admin/Member), Joined, kebab menu per row (`MenuButton`), counts in the headings ("Members · 3", "Invitations · 2").
- Success toast "Invitation sent to … | Copy link" in website colours (navy `#121a33`, gradient check).

**Functional**
- **F1 Role column.** `memberships.role` (`'admin' | 'member'`, owner keeps `is_owner` and is implicitly admin), migration, returned by `/api/members` and `/api/me` (`workspaces[].role`). Touches `db/schema.ts`, a migration, `workspaces/service.ts listMembers`, `auth/routes.ts` (me), `api.ts` types, `Members.tsx`, `ChooseWorkspace.tsx`, `AppShell` (workspace switcher subtitle if any).
- **F2 Permission gate.** New `requireAdmin` (owner or admin) in `http/session.ts`; apply to member invite / resend / cancel / remove-other / change-role, and to settings writes (`PATCH /api/settings`, `PUT/DELETE /api/settings/logo`; `workspaces/settings.ts` check changes from `isOwner` to `isOwner || role = 'admin'`). Owner-only stays: delete workspace, transfer ownership, erase-for-blocked. Web hides the controls by role.
- **F3 Change role.** `PATCH /api/members/:userId { role }` + row menu item "Make admin" / "Make member".
- **F4 Joined date.** Return `memberships.created_at` from `listMembers`.
- **F5 Invitation store.** New table `member_invitations` (id uuid, workspace_id, email citext, role, invited_by, created_at, sent_at, expires_at, accepted_at, revoked_at; unique pending per (workspace_id, email)) with **RLS** like the other workspace tables; `acceptInvite` reads it and inserts the membership with the invited role. Replaces `email_tokens` purpose `member_invite` (migrate open rows or let them run out; `deleteWorkspace` must delete the new table too). Gives "Invited" date (today there is no `created_at`), "by …" (join `users` on `invited_by`) and "Expires".
- **F6 List invitations.** `GET /api/members/invitations` (pending + recently expired), admin-only.
- **F7 Copy link.** Impossible with hashed tokens. Make the link re-derivable (HMAC over workspace id + invitation id, as `candidates/links.ts`) so `POST /api/members/invite` returns `{ invitation, link }` and `GET /api/members/invitations/:id/link` serves it again; validity checked against the row (not revoked/accepted/expired).
- **F8 Resend.** `POST /api/members/invitations/:id/resend`: new `expires_at = now + 7 d`, new `sent_at`, email again; counts against the invite rate limit. Expired rows show "Resend" inline (design).
- **F9 Cancel.** `DELETE /api/members/invitations/:id` (sets `revoked_at` or deletes); the old link stops working.
- **F12 Toast with an action.** `ui/Toast.tsx` today is text only, inverse colours, 3.6 s. Needs an optional action button ("Copy link"), a success icon, and a longer timeout / pause on focus so the action is reachable (keyboard users).
- **F14 Cleanup.** The hourly sweep (`jobs/sweep.ts`) deletes invitations expired/accepted/revoked for more than N days (today `email_tokens` rows live forever and hold colleagues' email addresses).

**Contradictions / decisions**
- **C4 (top)** Admin vs Member contradicts spec 5.1 ("Every member is an admin"), the non-goal "Separate reviewer or read-only roles", README ("The owner can remove members…", "the owner sets the workspace name…"), and today's code (any member invites; only the owner changes settings). *Decision:* (a) adopt Owner/Admin/Member as designed and update spec 5.1, section 3, section 7 and README — **recommended** (the owner already asked for it); (b) keep "everyone is an admin" and show only Owner/Member pills; (c) Admin only as a label with no rights difference.
- **C5 (top)** Admin rights are defined in one sentence ("inviting and removing members and changing the organization settings"); Member rights ("creates projects, invites candidates and reviews their results") imply Members **can no longer invite colleagues** (a removal of a right they have today). Undefined: can an Admin remove another Admin? change roles? promote someone to Admin? see the Invitations section? delete candidates by email (GDPR erase)? change retention? delete the workspace? hand over ownership? *Decision:* (a) Admin = everything except delete workspace and transfer ownership; Admins manage other Admins and Members (not the owner); Members manage projects/candidates/evaluations, see the member list read-only, cannot invite — **recommended**; (b) Members may still invite colleagues as Members only; (c) Admins cannot touch other Admins.
- **C6** Migration of existing members: today every member has admin-like rights (spec). *Decision:* (a) existing non-owners become **Admin** (no one loses rights) — **recommended**; (b) become Member.
- **C7** Ownership handover: the confirm text today says "You will become a regular member". *Decision:* (a) the previous owner becomes Admin — **recommended**; (b) Member; (c) owner picks.
- **C8** Invite dialog pre-selects **Admin** (`state = { role: 'admin' }`). *Decision:* (a) default Member (least privilege) — **recommended**; (b) Admin as drawn.
- **C9** The failure message "the email … couldn't be delivered. Check the address and try again." promises bounce detection. The mailer only sees submit-time failures (SMTP/Graph down, auth, throttling); a typo address is accepted and bounces later, unseen. Also the design implies nothing is created on failure, while today a valid orphan token is created and a 500 returned. *Decision:* (a) on send failure keep the invitation as "Not sent" in the Invitations list with Resend / Copy link (as candidate invitations do), dialog shows "The email couldn't be sent. Try again, or copy the link and send it yourself." — **recommended**; (b) roll back (delete the row) and show an error, no list entry; (c) keep the drawn wording (inaccurate).
- **C10 Copy link vs email verification.** `acceptInvite` sets `emailVerifiedAt = now` for a new account because owning the emailed link proved the mailbox. A copied link sent through another channel lets whoever holds it create a verified account for that address. *Decision:* (a) accounts created from an invitation start unverified and use the existing verify banner — **recommended** (safe, small); (b) accept the risk (the inviter vouches); (c) no Copy link for member invitations (drop it from toast and table).
- **C11** Duplicate invitation to an email with a pending one (today: allowed, two valid links). *Decision:* (a) treat as resend and update the role — **recommended**; (b) 409 "Already invited — use Resend".
- **C12** "Invited 10 Dec 2026 by Dana Whitfield" after a resend: is "Invited" the first or the last send, and does resend change "by"? *Decision:* (a) show the last send date and the original inviter — **recommended**; (b) first date.
- **C13** How long expired invitations stay listed ("Expired 8 Dec" row). *Decision:* (a) 30 days, then the sweep deletes them — **recommended**; (b) until cancelled.
- **C14** Every member row has a kebab, including "Dana Whitfield (you) · Owner", whose menu would be empty (the owner cannot leave or be removed). Menu items are not drawn anywhere. *Decision:* (a) owner's own row: no menu; others: Make admin/member, Make owner (owner only), Remove; own non-owner row: Leave — **recommended**; (b) design the menus first.
- **C15** What a Member sees on this page (no "Invite member" button? Invitations section hidden or read-only?) is not drawn. *Decision:* (a) member list read-only, Invitations hidden — **recommended**; (b) both read-only.
- **C16** Accepting an invitation when already a member (today: silently ignored). With roles: *Decision:* (a) keep the existing role — **recommended**; (b) apply the invited role.

---

## 3. InviteDialog

**V** Modal (`ui/Dialog.tsx`): title, subtitle "They get an email with a link to join Northwind Hiring.", Email, two radio cards Member/Admin with descriptions, "The link works for 7 days, until 17 Dec 2026." (date = now + `MEMBER_INVITE_TTL_MS`), Cancel / Send invitation, error alert at top.

**Functional** Role selection → **F1/F5** (`POST /api/members/invite { email, role }`), error semantics → **F10** (below), shown only to Owner/Admin → **F2**.
- **F10 Invite failure semantics.** Catch `MailError` in `inviteMember`, do not return 500; follow the decision in C9 (not-sent state or rollback). Also return 403 "Verify your email first." (exists) and 409 "already a member" (exists) as dialog errors.

**Contradictions** C5, C8, C9, C10, C11 (above). The error example uses tom.reyes, who in Main is listed as invited on 1 Dec — fine only if failed sends leave a "Not sent" row (C9 a).

---

## 4. Projects (`/app`, `pages/projects/ProjectsPage.tsx`)

**V** Same content as the code (header + subtitle, "New project" FAB, "Show archived (1)", cards with name, description, assessment title, "18 questions", "20 min", "No assessment uploaded yet"). Restyle of the cards only. No functional change, no contradiction (the card shows the project name and the assessment title, which are equal for template projects — same as today).

---

## 5. NewProjectDialog (`ProjectDialog.tsx`)

**V / UI-only**
- "Start from a template" becomes a collapsible section, closed by default, header shows "2 templates" (from `getTemplates().length`). Owner decision.
- Description label "Description (internal)" + hint "Only members of your organization see this, never candidates." (today "Description (admins only)"). Owner decision.
- Template rows unchanged (title, "18 questions · 20 min", description, "Use").

No functional change. Note: "Use" creates the project at once from the template and ignores the Name typed below (as today); with the section collapsed this is less confusing — no decision needed.

---

## 6. ProjectPage — Evaluations tab (`ProjectPage.tsx`, `evaluations/EvaluationsTab.tsx`)

**V** Identical structure and copy to the code: back link, title + description, "Preview as candidate", "Edit project", tabs, five stat tiles (Submitted 4/6, Average score 78%, Average time 17:43 limit 20:00, Meet thresholds 2/4, Decided 3/4), search + three filters, "Download CSV", table columns Candidate / Status / Score / Result / Decision / Time spent / Activity / Submitted with chips "+25% time", "time out", "2× left". Restyle only.

Checked: the sample numbers are internally consistent (averages and counts match the rows). No functional change, no contradiction.

---

## 7. ProjectAssessment — Assessment tab + AI guide (`AssessmentView.tsx`, `UploadZone.tsx`)

**V** Assessment card, chips, key values, section table, thresholds, collapsed "Questions and answers", "Replace the assessment" drop zone: all as today.

**Functional**
- **F15 AI guide.** First section, collapsible (closed): "How to create an assessment with an AI assistant", subtitle, 4 steps (Get the prompt / Paste it in an AI chat / Answer its questions / Upload the file), a `prompt.md` row with View (inline `<pre>`), Copy (clipboard + "Prompt copied…" confirmation) and Download. Source: repo-root `assessment-generator-prompt.md` (445 lines, 36,903 bytes). Delivery: import it in the web bundle (`?raw`, needs Vite `server.fs.allow` for the repo root; the Dockerfile already `COPY . .` so the build sees it) and compute size/lines at build time — or serve it from the API (`GET /api/assessment-prompt`, cacheable). Bundle is simpler; lazy-load the chunk so the 36 KB is fetched only when the guide opens. Shown on every project (with and without a file).

**Contradictions / decisions**
- **C17** Metadata "445 lines · 36 KB · updated 8 Dec 2026" is hard-coded in the design and will drift (the file was last committed 10 Dec). *Decision:* (a) compute size at build time and drop "updated" — **recommended**; (b) also show the build date; (c) no metadata.
- **C18** "The prompt includes a checker, so the file it gives you passes Vettora's upload rules." The checker is Python the AI runs only if it can run code (otherwise a manual checklist, prompt line 237). Overclaim. Also "in about 20 minutes" is invented. *Decision:* (a) "If the assistant can run code, it checks the file with the included checker; Vettora checks it again when you upload." and drop the time claim — **recommended**; (b) keep as drawn.
- **C19** Download filename `prompt.md` vs repo name `assessment-generator-prompt.md` (the README and spec refer to the latter). *Decision:* (a) download as `vettora-assessment-prompt.md` — **recommended**; (b) `prompt.md`; (c) the repo name.
- **C20** "Thresholds (visible to admins only)" (already in the code) now reads as "Members can't see this", which nothing enforces. *Decision:* (a) rename to "Thresholds (not shown to candidates)" — **recommended**; (b) hide thresholds from Members (new permission, not requested).

---

## 8. Evaluation detail (`/app/evaluations/:attemptId`, `EvaluationPage.tsx`)

**V** Same structure and copy as the code (header with avatar, Download PDF, Allow retake; Score/Time/Result/Submitted tiles; decision form "Last saved … by …", Clear decision, Save decision; thresholds with limitation text; activity timeline; sections table; answers per section with Flagged, time on question, Correct). Restyle only. No functional change.

**Data nit (no decision):** section times 5:52 + 8:00 + 6:00 = 19:52, but "Time spent 20:00 … submitted when time ran out". With section A finished early, the real total would be 19:52. Fix the sample if the artboard is reused for screenshots.

---

## 9. Candidates (`/app/candidates`, `candidates/CandidatesPage.tsx`)

**V** Same as code: header + subtitle, Download CSV, New candidate, "More" menu, search, "Status: All" filter, usage line "5 of 25 candidates started in December", table Candidate / Status / Project / Extra time / Actions, status labels (To review · 30/36, In progress, Advanced, On hold, Invited, Expired, Rejected, Not invited), inline "Invite", copy-link icon, toast "Invitation link copied". Restyle only (avatars, toast colours). Sample counts consistent (5 started). No functional change, no contradiction.

---

## 10. Settings (`/app/settings`, `settings/SettingsPage.tsx`)

**V** Same sections and copy as code (Brand: name, 7 swatches + custom colour, logo replace/remove, preview card; Privacy notice; Candidate data retention "12 months after their last activity", "deleted automatically every hour"; Discard / Save; Your notifications; Delete workspace with typed confirmation). Restyle only.

**Functional** Admins may edit settings (design's Admin definition) → **F2** (API check + web `owner` flag → `canManage`; text "Only the workspace owner can change these settings." changes).

**Contradictions / decisions**
- **C21** Delete workspace section is drawn without saying who sees it. With roles: *Decision:* (a) owner only (as today and spec 5.1) — **recommended**; (b) Admins too.
- **C22 (pre-existing, repeated in design)** The standard privacy notice says data is "deleted when the hiring process ends", while retention is "N months after their last activity" (default 6, sample 12). *Decision:* (a) reword the default notice to "kept for the period the company set, then deleted" — **recommended**; (b) leave it.
- **C23 Terminology:** "Organisation name" (Settings), "organization" (Choose, Members, InviteDialog), "workspace" ("Delete workspace", "Leave workspace", README). *Decision:* (a) "organization" in all user-facing copy (keep British "colour"; "organization" is valid Oxford spelling) — **recommended**; (b) "workspace" everywhere; (c) leave mixed.

---

## 11. Platform (`/app/platform`, `platform/PlatformPage.tsx`)

**V**
- Funnel table identical to code (Week of, Sign-ups, Verified, First assessment, First invitation, First candidate assessed, Active in week 4/8, Deleted; "—" while too young).
- Companies table gains a **Status** column (Active / Blocked / Deleted) instead of chips after the name — data already in `PlatformCompany.blocked/deleted`; web only.
- Actions as aligned icon buttons with hover labels ("Reset usage", "Block company", "Unblock company"); needs icons for reset (`restart_alt` exists), block (`block` exists), unblock (add e.g. `LockOpen`/`CircleCheck` to `ui/Icon.tsx`) and an accessible tooltip (title + `aria-label`, or a small tooltip component).

**Functional**
- **F16** Hide/disable "Reset usage" for deleted companies (the design still shows it for Kestrel Analytics; the code also shows it, and a deleted company has no usage rows). Web-only; optionally reject in `platform/service.ts resetUsage`.

**Contradictions / decisions**
- **C24** Reset usage on a Deleted company (design and code). *Decision:* (a) no reset for deleted — **recommended**; (b) keep.

---

## 12. Candidate pages (Welcome `/a/:token`, Test `/a/:token/test`, ThankYou, Legal `/legal/:doc`)

**V**
- Company logo slot: company logo or **empty** (owner decision). Today `take/Hero.tsx` and `TestPage.tsx` (`.qlogo`) fall back to `<Icon name="fact_check">` — remove the fallback (and the empty box).
- "Powered by Vettora" footer with the mark on Welcome, Test and ThankYou (new small component).
- Welcome: same content as `take/Intro.tsx` (chips 20 min / 18 questions / 3 sections, rules list, section table, practice question, "Your details" from the file's `candidateFields`, privacy notice + consent, Begin). Test: two timers, question navigator, section dots, flags, "2 of 6 answered · 1 flagged", Next section — as today. ThankYou as today.
- Legal: Vettora header link and placeholder banner — as today (`legal/LegalPage.tsx`).

No functional change.

**Contradictions / decisions**
- **C25** The Welcome sample "Hello Aiko, thank you for applying…" sits in the project's **welcome message**, which is one static text per project; it cannot greet each candidate by name. *Decision:* (a) change the sample text (no feature) — **recommended**; (b) support a `{name}` placeholder in the welcome message (new feature).
- **C26** Legal sample says "Frankfurt, Germany (Google Cloud europe-west3)"; the page renders `VITE_DATA_REGION`, and the deploy default region is `europe-west1` (Belgium). Not a code change; *decision:* confirm the production region and set `VITE_DATA_REGION` to match — (a) keep the env-driven text — **recommended**.

---

## 13. Shell / cross-cutting

**V**
- App rail: `/brand/vettora-icon.svg` instead of `fact_check` (`shell/AppShell.tsx` line ~154) and in `AuthCard`.
- Toasts in website colours (navy `#121a33`, gradient check) — `.toast` in `theme/tokens.css` uses `--inv`. Combined with F12.
- Workspace pages otherwise keep the Material style driven by the workspace brand colour (spec 5.7), so auth pages and toasts use Vettora colours while the app chrome uses the company colour — intended by the owner's decisions; no decision needed.
- Not drawn but present today: verify-email banner, DPA banner, cap-reached notice, blocked-company screen, empty states, loading/error states. Keep as is.

---

## Decisions needed (deduplicated, most important first)

1. **C4 Roles at all?** Adopt Owner/Admin/Member and update spec 5.1, section 3 non-goals, section 7 and README? (a) yes — recommended; (b) keep "every member is an admin"; (c) Admin label without rights.
2. **C5 Rights matrix.** Recommended: Admin = everything except delete workspace and transfer ownership, manages other Admins/Members; Member = projects, candidates, evaluations, read-only member list, **cannot invite colleagues** (today they can). Alternatives: Members may invite Members only; Admins cannot touch other Admins.
3. **C6 Existing members on migration:** (a) Admin — recommended (no one loses rights); (b) Member.
4. **C10 Copy link vs email verification:** (a) invite-created accounts start unverified — recommended; (b) accept the risk; (c) drop Copy link for member invitations.
5. **C9 Invite email failure:** (a) keep a "Not sent" invitation with Resend/Copy link and honest wording — recommended; (b) roll back and show an error; (c) the drawn "couldn't be delivered, check the address" wording (cannot be detected).
6. **C8 Default role in the dialog:** (a) Member — recommended; (b) Admin as drawn.
7. **C7 Previous owner after handover:** (a) Admin — recommended; (b) Member; (c) owner picks.
8. **C11 Re-inviting a pending email:** (a) acts as resend and updates the role — recommended; (b) 409.
9. **C15 What Members see on the Members page:** (a) read-only list, no Invitations section — recommended; (b) both read-only.
10. **C14 Row menus:** (a) none on the owner's own row; others Make admin/member, Make owner (owner only), Remove; own row Leave — recommended; (b) design first.
11. **C21 Delete workspace:** (a) owner only — recommended; (b) Admins too.
12. **C1 Join page context:** (a) show org, inviter, role, read-only email (new preview endpoint) — recommended; (b) as drawn.
13. **C13 / C12 Invitation list details:** expired rows kept 30 days then purged (recommended) vs until cancelled; "Invited" = last send date, original inviter (recommended) vs first date.
14. **C16 Already a member accepts:** (a) keep existing role — recommended; (b) apply invited role.
15. **C18 / C17 / C19 AI guide copy:** soften the checker claim and drop "about 20 minutes" (recommended); size computed at build, no "updated" date (recommended); download name `vettora-assessment-prompt.md` (recommended) vs `prompt.md`.
16. **C20 Thresholds label:** (a) "Thresholds (not shown to candidates)" — recommended; (b) hide from Members.
17. **C24 Platform reset on deleted companies:** (a) hide — recommended; (b) keep.
18. **C23 Terminology:** (a) "organization" everywhere user-facing — recommended; (b) "workspace"; (c) leave mixed.
19. **C22 Default privacy notice vs retention:** (a) reword — recommended; (b) leave.
20. **C25 "Hello Aiko" welcome:** (a) fix the sample — recommended; (b) `{name}` placeholder feature.
21. **C2 / C3 / C26 (low):** undrawn auth states keep today's messages; same brand panel on all auth pages; legal region stays env-driven (confirm production region).

---

## Suggested work packages (independently shippable)

| # | Package | DB | API | Web | Size |
|---|---|---|---|---|---|
| WP1 | **Brand and shell** — Vettora mark in rail and AuthCard; candidate logo slot empty without a logo; "Powered by Vettora" footer; Toast restyle + success icon + optional action button + longer/pausable timeout (F12) | — | — | `AppShell.tsx`, `AuthCard.tsx`, `take/Hero.tsx`, `take/TestPage.tsx`, `take/ThankYou.tsx`, `ui/Toast.tsx`, `tokens.css` | S |
| WP2 | **Auth two-panel layout** — brand panel with hero copy, gradient button, SignIn link layout, Choose avatars | — | — | `AuthCard.tsx` (+ CSS shared with `landing.css`), small edits in SignIn/Choose | S–M |
| WP3 | **Small UI fixes** — NewProject collapsible templates + "Description (internal)" hint; Thresholds label (C20); Platform Status column, icon buttons with tooltips, no reset for deleted (F16); terminology/copy (C23, C22) | — | optional guard in `platform/service.ts resetUsage` | `ProjectDialog.tsx`, `AssessmentView.tsx`, `PlatformPage.tsx`, `ui/Icon.tsx`, `SettingsPage.tsx` copy | S |
| WP4 | **AI assessment guide** (F15) — collapsible guide, 4 steps, View/Copy/Download of the prompt, build-time size | — | none if bundled (else `GET /api/assessment-prompt`) | new `AssessmentGuide.tsx` in `pages/projects`, `ProjectPage.tsx`, `vite.config` `fs.allow`, lazy chunk | S–M |
| WP5 | **Member invitations** (F5–F10, F13, F14) — invitation table with RLS, HMAC links, list / resend / cancel / copy link, honest failure handling, sweep cleanup, Join preview; Members page Invitations section, Invite dialog (role selector hidden until WP6, or role fixed to the default), toasts with Copy link | new `member_invitations` + RLS policy + migration (retire `email_tokens` `member_invite`; `deleteWorkspace` purge) | `workspaces/service.ts`, `workspaces/routes.ts`, new `members/links.ts` (or reuse `candidates/links.ts` pattern), `auth/tokens.ts`, `jobs/sweep.ts`, `email/templates.ts` | `Members.tsx` (split into page + `InviteDialog.tsx` + `InvitationsTable.tsx`), `Join.tsx`, `api.ts` | L |
| WP6 | **Roles** (F1–F4) — Owner/Admin/Member, rights matrix, change role, settings for Admins, Joined date, handover semantics, role on invitations, spec/README update | `memberships.role` + migration (existing members per C6); `member_invitations.role` if WP5 shipped first | `http/session.ts requireAdmin`, `workspaces/service.ts` (invite/remove/transfer/listMembers/acceptInvite), `workspaces/settings.ts`, `auth/routes.ts` (me), new `PATCH /api/members/:userId` | `Members.tsx` row menus + role pills, `InviteDialog` role radios, `SettingsPage.tsx` gating, `ChooseWorkspace.tsx`, `api.ts`; spec + README | M–L |
| WP7 | **Visual restyle of the remaining workspace pages** — Projects cards, Evaluations tab, Evaluation detail, Candidates, Settings, candidate Welcome/Test/ThankYou spacing and avatars to match the artboards | — | — | CSS in `tokens.css` + minor markup | M |

Ordering: WP1–WP4 and WP7 are independent and web-only (WP4 touches the build). WP5 and WP6 can ship in either order; doing **WP6 first** avoids a second migration for the invitation role, doing **WP5 first** fixes the 500-on-failure bug and the uncopyable link sooner. Decisions 1–5 block WP5/WP6; decisions 15–20 block only their small packages.
