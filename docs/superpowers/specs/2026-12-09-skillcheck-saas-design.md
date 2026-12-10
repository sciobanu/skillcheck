# SkillCheck as a hosted product — design

Date: 2026-12-09
Status: draft for approval

## 1. Intent

SkillCheck today is a single-page prototype (`index.html`) in which everything, including accounts, answer keys, timing and scoring, lives in one browser's local storage. It works for demos, but it can't be used with real candidates.

The goal is to turn it into a hosted, multi-company web product that small and mid-sized companies sign up for themselves, use, free for now, and use to give candidates timed, auto-scored assessments.

**Why now, and what success means.** The product exists to **test whether companies will pay**. The first step is lean and **free**: get real companies using it and measure the funnel (sign-up, first assessment sent, first candidate assessed, still active after 4 and 8 weeks). Paid plans come once usage shows it's worth charging for. Anything that doesn't serve that test waits.

## 2. Decisions made with the product owner

| Topic | Decision |
|---|---|
| Build approach | A full web app with its own server and database (not a back-end-as-a-service add-on to the prototype, and not reselling an existing tool) |
| Customers | Many organisations. Each company has its own isolated workspace |
| First customers | Small and mid-sized companies that sign up and pay by themselves (self-service). No sales process |
| Pricing model | Monthly or yearly subscription plans with a candidate allowance per month, **later**. For now SkillCheck is free: no payment, no card, no Stripe |
| Technology | TypeScript throughout: React web app, Node server, PostgreSQL |
| Goal of v1 | Test willingness to pay. Lean first version |
| Who builds it | The product owner, part-time, with Claude. Hence two releases: a core first release and a follow-up (section 5.11) |
| Scope of v1 | As listed in section 5, accepted as proposed |
| Hosting | EU or elsewhere. Not a hard constraint |

## 3. Goals, non-goals, anti-goals

**Goals**
- A company can go from sign-up to a candidate's finished, scored assessment in under 15 minutes, without help.
- A candidate can't see correct answers, change the clock or lose answers to a dropped connection.
- One company can never see another company's data.
- The owner can see the funnel and revenue numbers needed to decide whether to continue.

**Non-goals for v1** (they come later, if companies pay)
- Payment of any kind: Stripe, plans, prices, invoices, VAT. The design for them (subscriptions with a monthly candidate allowance) is kept in section 11 for later.
- Question statistics, candidate comparison and blind review (all exist in the prototype; port later).
- Read-only or reviewer roles beyond the three roles in section 5.1 (Owner, Admin, Member).
- Company single sign-on (SAML, Microsoft or Google sign-in for admins).
- Connections to applicant tracking systems (Greenhouse, Workable and the like), and a public API.
- Generating question sets with AI inside the app. The external prompt (`assessment-generator-prompt.md`) remains the way to produce new files.
- Invoices and bank transfer, contracts, per-customer data-processing agreements.
- Interface languages other than English. (Assessment content can be in any language the file uses.)
- Native mobile apps. The web app works on phones.

**Anti-goals** (would make v1 a failure even if it works)
- Months of building before a single company can try it.
- A candidate experience that feels like surveillance or is unreliable: lost answers, a clock that jumps, a failed submit.
- A data leak between companies, or keeping candidate data longer than the company chose.
- A usage cap that cuts off a candidate mid-assessment.

## 4. Approaches considered

1. **Prototype plus a hosted back end (Supabase or similar).** Fastest, but the logic stays in the browser unless rewritten anyway, and it ties the product to that platform. Not chosen.
2. **A full web app with its own server and database.** Chosen by the product owner for control: the server owns time, answer keys and scoring; the data model and billing are fully under our control.
3. **Use an existing assessment tool.** Cheapest for one company's own hiring, but it doesn't test a product. Not chosen.

Within option 2, Java 21 + Spring Boot was considered against TypeScript throughout. TypeScript was chosen: the prototype's scoring, validation, timing and file-checking logic is already JavaScript and can be shared by browser and server, and one language across the stack is faster for a small team.

## 5. What v1 does

### 5.1 Companies, sign-up and members
- Sign-up with company name, the person's name, email and password. The email must be verified before the first assessment is sent.
- Each company is a **workspace**. All data belongs to exactly one workspace.
- Members are invited by email. Each member has one of three roles in the organization:
  - **Owner**: the person who signed up. Can do everything, and is the only one who can manage billing, delete the organization and hand ownership to another member. After a handover the previous owner becomes an Admin. The owner's role can't be changed and the owner can't be removed.
  - **Admin**: everything except deleting the organization and handing over ownership. Edits the organization's settings, and removes and changes the role of Admins and Members (never the owner).
  - **Member**: works with projects, candidates and evaluations, may invite colleagues, and sees the member list without changing it. Can leave the organization.
  - Every member, whatever the role, switches their own submission emails on or off.
- Admin sign-in: email and password, password reset by email. Optional two-step sign-in (an authenticator app) for admins. *(In the follow-up release, section 5.11.)*
- A person can belong to more than one workspace and switch between them.

### 5.2 Free access and the usage cap
- SkillCheck is **free for now**. Sign-up asks for no card and there is no payment of any kind.
- Each workspace has a **free monthly cap** on candidates, to limit abuse and running costs. *My call:* 25 candidates per calendar month, a configuration value that the SkillCheck owner can also raise for one workspace from the internal list.
- **What counts as a candidate**: one assessment started by an invited candidate (the moment they press Begin). Previews by admins never count. A retake the admin allows counts again. Invitations that are never started don't count.
- When the cap is reached, invited candidates who haven't started see a friendly "this assessment isn't available right now, the hiring team has been told" message, and the admins get an email and an in-app notice. **A candidate who has already started is never interrupted.** The count resets on the first day of the next month.
- The data model keeps a plan and status per workspace (all "free" for now) and the monthly usage count, so paid plans can be added later without reworking it (section 11).
- The landing page says it's free during an early-access period, so no one is surprised when paid plans arrive.

### 5.3 Projects and question files
These behave as in the prototype:
- projects with name, description and welcome message, plus duplicate;
- JSON upload with the same file format and the same validation;
- editing a single question;
- downloading the JSON;
- preview as candidate, which is never saved and never counted.

Each project has a **state**: Draft, Ready, Active, Suspended, Archived or Deleted.
- A new project is Draft; storing a valid assessment (upload, question edit, template, duplicate with a file) makes it Ready.
- Only Owners and Admins change a state: activate (Ready → Active), suspend (Active → Suspended), resume (Suspended → Active), archive (Active or Suspended → Archived), reactivate (Archived → Active), delete (Draft, Ready, Suspended or Archived) and restore (Deleted → the state before, for 30 days).
- Only an Active project takes new invitations, resends and retakes.
- Suspended: a candidate who opens the link is told the test is paused; anyone already in the test can finish. On resume, every link still open when the project was suspended gets the suspended time back.
- Archived: links are closed, the project is read-only, its evaluations stay readable.
- Deleted: hidden everywhere except the list of all projects; links are closed. After 30 days the hourly job erases the project with its invitations, attempts and reviews; the candidates stay.
- A test already started is never stopped by a state change: it can be saved and submitted whatever the state.

On top of that, **template question sets** (3-5 at launch, for common roles such as customer support, sales, backend developer and office administration) can be copied into a new project. They are written with the existing generator prompt and checked with its checker.

The file format stays **fully compatible** with the prototype and with `assessment-generator-prompt.md`: the same keys (`shuffleQuestions`, `shuffleOptions`, `pickQuestions`, `code`, `hrOnly` and so on) and the same scoring rules. Changing an assessment never changes one a candidate has already started: each attempt keeps a copy of the version it started with, as in the prototype.

### 5.4 Candidates
- Admins add candidates to a project one by one or by CSV import (same columns as the prototype: name, email instead of username, projects, extra time). Extra time stays: 0, +25 %, +50 % or +100 %.
- **Candidates have no account and no password.** Each invitation sends an email with a personal link to that one assessment. The link is long, random and unguessable, and only works for that candidate and that assessment. Admins can resend it or copy it to send another way. *My call:* links expire after 14 days unused (configurable per project); a started assessment can be resumed with the same link until it's submitted.
- A candidate can be invited to several projects, and each invitation is separate.
- **Retakes** *(my call)*: allowing a retake keeps the earlier attempt instead of deleting it (the prototype deletes it). An invitation can have several attempts. The latest submitted one is shown in lists, exports and decisions, and the earlier ones are listed on the detail page as "previous attempts". Each retake counts as a candidate (see 5.2).

### 5.5 Taking an assessment
The candidate experience matches the prototype, with the trust moving to the server:
- the intro page with the welcome message, practice question, privacy notice and required consent;
- countdowns, the question navigator, flags, keys 1-9, the larger-text toggle, warnings at 5 and 1 minutes, the confirm dialogs and the thank-you screen.

What changes:
- **The server owns the clock.** It records the start time and computes every deadline. The browser shows the countdown but can't extend it. Answers arriving after a deadline (plus a small grace for network delay, *my call: 5 seconds*) are rejected. Moving to the next section and the final submission happen on the server when time runs out, even if the candidate has closed the page.
- **The server sends one section at a time**, without correct answers, explanations or `hrOnly`. The question pool draw and the shuffling happen on the server when the assessment starts, and are stored with the attempt.
- **Every answer is saved as it's given.** If the connection drops, the page shows a clear "offline: your latest answers are not saved yet" bar and keeps the answers locally, then sends them as soon as it's back. Reopening the link resumes where the candidate was.
- **Answers that arrive late** *(my call)*: the server can't trust the browser's clock, so it decides by arrival time. Answers count if they arrive before the deadline plus a grace period. *My call:* 5 seconds while online; when the page reports that it was offline, the grace is 60 seconds, so a short connection drop costs nothing. Anything later is dropped, and the candidate sees which answers did not count. The promise of no lost answers therefore covers short drops; a long outage after a deadline can still lose answers, and that is stated in the candidate instructions.
- **Scoring happens on the server** when the attempt is submitted. The rules stay as in the prototype: exact match, no partial credit, pooled sections count only drawn questions, and the `hrOnly` checks give a provisional result.
- The **activity log** stays (leaving and returning to the page, copy, paste) and candidates are told about it, as in the prototype.

### 5.6 Reviewing results
- From the prototype:
  - the evaluations list, with search, filters and sorting;
  - the detail page, with scores, thresholds, section times, answers, per-question timing and activity;
  - Advance, Hold or Reject with a note, showing who decided and when;
  - Allow retake;
  - PDF report and CSV export.
- An email to the workspace's admins when a candidate submits. *(My call. Each admin can switch it off for themselves. Members aren't tied to projects in v1, so "project admins" means every member.)*
- **Correcting an answer key** *(my call)*: editing a question changes it for attempts that start afterwards only, as in the prototype. Re-scoring submitted attempts is not in v1. The edit dialog says so plainly. A "re-score with the corrected key" action is a candidate for right after v1.

### 5.7 Branding
- Workspace name, logo and brand colour, which drives the whole palette as in the prototype. They show on the candidate pages, in the invitation emails and in the PDF. Admin pages use the brand colour too.

### 5.8 Personal data (GDPR basics)
SkillCheck processes candidates' personal data on behalf of each company, so the company is the controller and SkillCheck the processor.
- A standard **data-processing agreement** that the owner accepts at sign-up, plus a public list of the services that process data on SkillCheck's behalf (hosting, email, error monitoring).
- Every company can edit its **candidate privacy notice**. Candidates must accept it before starting, and the acceptance time is stored.
- **Retention**: each workspace chooses how long candidate data is kept after an assessment is submitted. *My call:* the default is 6 months, the options are 1-24 months, and deletion runs automatically every day. Admins can also delete a candidate, or everything about a candidate's email address, at any time.
- **Export**: everything about one candidate as a JSON file, for access requests.
- An **audit log** of admin actions: viewing a candidate's results, exporting, deleting, changing decisions, changing settings. It is kept for 12 months and visible to the owner. *(My call:)* audit events point to candidates by internal ID only; once a candidate is deleted, the log shows "deleted candidate".
- **Backups** *(my call)*: deleted data can survive in database backups for up to 30 days, until those backups expire. This is common practice, is stated in the data-processing agreement, and restored backups re-run the deletion job before use. No per-candidate encryption in v1.
- Data is encrypted in transit and at rest. The hosting region is a builder's call (section 9), and the privacy page states where data is stored.

### 5.9 For the SkillCheck owner (internal)
- **Funnel numbers**: sign-ups, verified, first assessment uploaded or template copied, first invitation sent, first candidate assessed, active in weeks 4 and 8, workspace deleted. Weekly, by sign-up cohort.
- An internal list of workspaces: usage this month, cap, last activity. Read-only, behind a separate internal sign-in. Support staff can't see candidate answers.
- Error monitoring, uptime checks and daily database backups kept for 30 days, with a tested restore.

### 5.10 Public site
- A landing page with what SkillCheck does, the early-access note, and a sign-up button, plus the privacy policy, terms of service and the data-processing agreement. *The legal texts need a lawyer's review before launch; the builder provides placeholders.*

### 5.11 Two releases
Because it's built part-time, the work ships in two steps.

**Release 1: the core journey** (the smallest thing a real company can use end to end)
- sign-up, email verification, workspace, inviting members (5.1, without two-step sign-in);
- the usage cap (5.2);
- projects, JSON upload with validation, editing a question, preview, and **two** template question sets (5.3);
- candidates by email link, CSV import, extra time, retakes (5.4);
- the server-owned assessment flow with autosave, auto-submit and the activity log (5.5);
- the evaluations list, detail page, decisions with notes and CSV export (5.6);
- branding (5.7);
- consent, retention with automatic deletion, deleting a candidate, the data-processing agreement (5.8);
- funnel numbers, error monitoring and backups (5.9), and the landing page with legal placeholders (5.10).

**Release 2: right after, before inviting companies beyond the first few**
- two-step sign-in for admins;
- the PDF report (Release 1 can keep the prototype's in-browser PDF for admins, since admins may see the answer key);
- the audit log and the candidate data export (5.8);
- the internal list of workspaces (5.9);
- more template question sets and the submission email (5.6).

## 6. Architecture (guidance for the builder)

- **Repository**: one TypeScript monorepo with:
  - the web app (React);
  - the API server (Node);
  - a **shared package** with the question-file format, its validation, scoring, timing calculations and the pool/shuffle logic, ported from the prototype's `validate`, `grade`, `deadlines` and `makeAttempt` functions and the Python checker's rules;
  - database migrations.
- **The shared package is the single source of truth** for the file format. The server uses it for validation and scoring. The web app uses it for showing validation errors and countdowns. The checker in `assessment-generator-prompt.md` must agree with it: a test suite runs both on the same set of good and bad files.
- **Database**: PostgreSQL. Every table that holds company data has a workspace column, and **row-level security** in the database enforces that a request only ever sees its own workspace's rows, as a second guard behind the application's own checks.
- **Time**: all deadlines are computed from server timestamps. A background job runs the automatic section moves and submissions for attempts whose pages are closed. It is safe to run more than once.
- **Email**: a transactional email service for verification, invitations, submission notices, billing warnings and retention warnings. Emails carry the company's name and logo but are sent from a SkillCheck address.
- **PDF**: in Release 2 the PDF report is generated on the server, reusing the prototype's layout and the Noto fonts already in the repo.
- The choice of web framework (for example Next.js or a React single-page app with a separate NestJS or Fastify server), the ORM, the job runner and the email provider is left to the builder.

## 7. Data model (outline)

- **Workspace**: name, brand (colour, logo), privacy notice, retention months, plan ("free" for now), status, monthly cap.
- **User** (admins): name, email, password hash, two-step secret. **Membership**: user, workspace, owner flag, role (admin or member; the owner is always Owner).
- **Project**: workspace, name, description, welcome message, status (draft, ready, active, suspended, archived, deleted) with when it last changed, when it was suspended, when it was deleted and the status before the delete, current assessment (JSON) and its file name and upload time.
- **Candidate**: workspace, name, email, extra time.
- **Invitation**: project, candidate, link token (stored hashed), status, sent and expiry times.
- **Attempt**: invitation, a frozen copy of the assessment as drawn and shuffled, start time, time factor, current section, section start, answers, flags, per-question timing, activity events, consent time, submitted time, auto-submitted, score summary, preview flag (previews are never stored long-term).
- **Review**: attempt, decision, note, who, when.
- **Usage**: workspace, billing month, candidates started.
- **AuditEvent**: workspace, user, action, target, time.

## 8. Quality bar

- Automated tests for:
  - the shared package: scoring, pools, shuffles, timing, validation, and agreement with the Python checker;
  - workspace isolation: one workspace's request must not reach another's data, through the application or through row-level security;
  - the timing edge cases: closed page, late answers, section expiry while offline;
  - the usage cap: counting, the reset, and never interrupting a started candidate.
- End-to-end tests for the two main journeys:
  - a company signs up, copies a template and invites a candidate;
  - the candidate takes and submits the assessment, and the admin reviews it.
- Accessibility: keyboard use and screen-reader labels on the candidate pages, which are the ones most people see.

## 9. Left to the builder

- Frameworks, libraries, ORM, job runner, email provider and hosting provider.
- **Hosting region.** The product owner is open to the EU or elsewhere. *My call as the default:* an EU region, because it keeps GDPR simplest for European customers and candidates.
- The order of work inside each release (section 5.11), as long as a usable end-to-end journey exists early.
- The exact look of the new pages (landing, sign-up, billing, settings), following the prototype's Material 3 style.

## 10. Open questions for the product owner

- **Legal entity and domain**: who runs SkillCheck (company or person, which country), which the terms, privacy policy and data-processing agreement need even while it's free. And the domain name.

## 11. Later: paid plans (kept for when payment is switched on)

- Monthly or yearly plans in two tiers (working names Starter and Team), each with a candidate allowance per month and a number of admin seats, a yearly discount, and a trial with no card.
- Stripe Billing: Checkout, the customer portal for cards, invoices, cancelling and switching between monthly and yearly; Stripe Tax for VAT; webhooks keep the stored plan and status in step.
- The allowance replaces the free cap; a candidate already started is never interrupted.
- When a subscription or trial ends without payment, the workspace becomes read-only; results stay visible, and data is deleted under the retention rules or 90 days after the end, whichever comes first.
- Still to decide then: prices, allowances, seats, currencies, and whether only businesses may buy.
