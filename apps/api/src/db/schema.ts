import { sql } from "drizzle-orm";
import type { ActivityEvent, AssessmentFile, AttemptClock } from "@skillcheck/engine";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  uniqueIndex,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const citext = customType<{ data: string }>({
  dataType() {
    return "citext";
  },
});

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  plan: text("plan").notNull().default("free"),
  status: text("status").notNull().default("active"),
  monthlyCap: integer("monthly_cap").notNull().default(25),
  brandColor: text("brand_color").notNull().default("#0b57d0"),
  logo: jsonb("logo"),
  privacyNotice: text("privacy_notice").notNull().default(""),
  retentionMonths: integer("retention_months").notNull().default(6),
  dpaAcceptedAt: timestamp("dpa_accepted_at", { withTimezone: true }),
  dpaVersion: text("dpa_version"),
  /** Set with status = 'deleted': the row stays (without its data) for the funnel. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /** Funnel milestones (spec 5.9): each is set once, on first use. */
  firstAssessmentAt: timestamp("first_assessment_at", { withTimezone: true }),
  firstInviteAt: timestamp("first_invite_at", { withTimezone: true }),
  firstAssessedAt: timestamp("first_assessed_at", { withTimezone: true }),
  /** The code in the company's referral link (/signup?ref=…); random, so a link can't be guessed from the name. */
  referralCode: text("referral_code")
    .notNull()
    .default(sql`substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)`),
  /** Extra candidates earned through referrals, used one per start once the month's cap is reached. */
  credits: integer("credits").notNull().default(0),
  /** Set while owners and admins require two-step verification (2FA) here: members without it can only set it up. */
  requireTwoFactorAt: timestamp("require_two_factor_at", { withTimezone: true }),
  /** Who turned the requirement on (shown in Settings › Security). */
  requireTwoFactorBy: uuid("require_two_factor_by"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("workspaces_referral_code").on(t.referralCode)]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: citext("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Set by the platform admin: the person can't sign in and has no session. */
  blockedAt: timestamp("blocked_at", { withTimezone: true }),
  /**
   * Set when the platform admin deleted the account: the row stays (as "Deleted user", with a placeholder address and
   * no password) so the decisions and invitations it made still point at it.
   */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /** When the person last used the app, to the quarter hour. */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  /** Wrong passwords or codes since the last successful sign-in; past a few, sign-in waits until signin_locked_until. */
  failedSignins: integer("failed_signins").notNull().default(0),
  signinLockedUntil: timestamp("signin_locked_until", { withTimezone: true }),
  /** The authenticator secret, encrypted (auth/totp.ts). Set at setup; in use once totp_enabled_at is set. */
  totpSecret: text("totp_secret"),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  /** The last 30-second step a code was accepted for, so a code works once. */
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  /** SHA-256 hashes of the unused backup codes (auth/two-factor.ts); each works once instead of an app code. */
  totpBackupCodes: jsonb("totp_backup_codes").$type<string[]>(),
  /** Sign-in emails sent to this account (auth/service.ts claimAuthMail): when last, and how many on auth_mails_day. */
  verifyMailAt: timestamp("verify_mail_at", { withTimezone: true }),
  resetMailAt: timestamp("reset_mail_at", { withTimezone: true }),
  authMailsDay: text("auth_mails_day"),
  verifyMailsToday: integer("verify_mails_today").notNull().default(0),
  resetMailsToday: integer("reset_mails_today").notNull().default(0),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    isOwner: boolean("is_owner").notNull().default(false),
    /** "admin" or "member"; ignored for the owner, whose role is always "owner". */
    role: text("role").notNull().default("member"),
    /** This member's own switch for the submission emails. */
    notifySubmissions: boolean("notify_submissions").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    // At most one owner per workspace; the handover clears the old owner before setting the new one.
    uniqueIndex("memberships_one_owner").on(t.workspaceId).where(sql`${t.isOwner}`),
    check("memberships_role_check", sql`${t.role} IN ('admin', 'member')`),
  ],
);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  currentWorkspaceId: uuid("current_workspace_id").references(() => workspaces.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** When this session last entered an authenticator code; the platform needs it within PLATFORM_MFA_MS. */
  mfaAt: timestamp("mfa_at", { withTimezone: true }),
  /** Signed in with the password but not yet with the 2FA code: only the code step and signing out work. */
  mfaPending: boolean("mfa_pending").notNull().default(false),
  createdAt: createdAt(),
});

/** Sign-in emails (verify, reset) sent per UTC day, across all accounts: past a ceiling, none go out that day. */
export const authMailDays = pgTable("auth_mail_days", {
  day: text("day").primaryKey(),
  sent: integer("sent").notNull().default(0),
});

export const emailTokens = pgTable("email_tokens", {
  id: text("id").primaryKey(),
  purpose: text("purpose", { enum: ["verify", "reset", "member_invite"] }).notNull(),
  email: citext("email").notNull(),
  userId: uuid("user_id").references(() => users.id),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  invitedBy: uuid("invited_by").references(() => users.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/**
 * An invitation to join a workspace. The emailed link carries a MAC over the workspace and row ids (invite-links.ts),
 * so the same link works again after a resend. Accepted and revoked rows stay until the sweep deletes them.
 */
export const memberInvitations = pgTable(
  "member_invitations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    email: citext("email").notNull(),
    role: text("role").notNull(),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    /** When the last email went out; null while it is being sent or after it failed ("not sent"). */
    sentAt: timestamp("sent_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    // One open invitation per address and workspace; inviting again updates it.
    uniqueIndex("member_invitations_open_email")
      .on(t.workspaceId, t.email)
      .where(sql`${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL`),
    check("member_invitations_role_check", sql`${t.role} IN ('admin', 'member')`),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    welcome: text("welcome").notNull().default(""),
    linkDays: integer("link_days").notNull().default(14),
    /** Kept for the old revision during the deploy; written as status in (suspended, archived, deleted), never read. */
    archived: boolean("archived").notNull().default(false),
    assessment: jsonb("assessment"),
    fileName: text("file_name"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    /** Who uploaded (or last edited) the assessment file; emptied if that user's row is ever removed. */
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    /** draft, ready, active, suspended, archived or deleted; see projects/states.ts. */
    status: text("status").notNull().default("draft"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** The state a deleted project returns to on restore. */
    statusBeforeDelete: text("status_before_delete"),
  },
  (t) => [
    index("projects_workspace_id_idx").on(t.workspaceId),
    check(
      "projects_status_check",
      sql`${t.status} IN ('draft', 'ready', 'active', 'suspended', 'archived', 'deleted')`,
    ),
    check(
      "projects_status_before_delete_check",
      sql`${t.statusBeforeDelete} IS NULL OR ${t.statusBeforeDelete} IN ('draft', 'ready', 'active', 'suspended', 'archived')`,
    ),
  ],
);

export const candidates = pgTable(
  "candidates",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text("name").notNull(),
    email: citext("email").notNull(),
    extraTime: integer("extra_time").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("candidates_workspace_email").on(t.workspaceId, t.email),
    check("candidates_extra_time_check", sql`${t.extraTime} IN (0, 25, 50, 100)`),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidates.id, { onDelete: "cascade" }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attemptsAllowed: integer("attempts_allowed").notNull().default(1),
    /** Signed into the candidate's link; a resend raises it, so the previous link stops working. */
    linkVersion: integer("link_version").notNull().default(0),
    /** When the candidate may begin: a set time, or when a manual start was pressed. Null: no wait (see manualStart). */
    opensAt: timestamp("opens_at", { withTimezone: true }),
    /** Waits for a member to press Start; until then opensAt is null. */
    manualStart: boolean("manual_start").notNull().default(false),
    /** The member who keeps in contact with the candidate, sets up the meeting and supervises the test. */
    coordinatorId: uuid("coordinator_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invitations_project_candidate").on(t.projectId, t.candidateId),
    index("invitations_workspace_id_idx").on(t.workspaceId),
  ],
);

export const usage = pgTable(
  "usage",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    month: text("month").notNull(),
    started: integer("started").notNull().default(0),
    invitesSent: integer("invites_sent").notNull().default(0),
    capNotifiedAt: timestamp("cap_notified_at", { withTimezone: true }),
    /** Starts this month paid with a credit, after the cap was reached. */
    creditsUsed: integer("credits_used").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.month] })],
);

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    invitationId: uuid("invitation_id")
      .notNull()
      .references(() => invitations.id, { onDelete: "cascade" }),
    seed: text("seed").notNull(),
    drawn: jsonb("drawn").$type<AssessmentFile>().notNull(),
    clock: jsonb("clock").$type<AttemptClock>().notNull(),
    answers: jsonb("answers").$type<Record<string, string[]>>().notNull().default({}),
    flags: jsonb("flags").$type<Record<string, true>>().notNull().default({}),
    qtimes: jsonb("qtimes").$type<Record<string, number>>().notNull().default({}),
    /** Answers accepted only because the page reported being offline (the longer grace): shown to the reviewers. */
    offlineLateAnswers: integer("offline_late_answers").notNull().default(0),
    events: jsonb("events")
      .$type<{ t: number; k: ActivityEvent["k"]; s: number }[]>()
      .notNull()
      .default([]),
    fields: jsonb("fields").$type<{ title: string; value: string }[]>().notNull().default([]),
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull(),
    status: text("status", { enum: ["in_progress", "submitted"] }).notNull(),
    score: jsonb("score").$type<{ total: number; max: number; result: "ok" | "warn" | "fail" | null }>(),
    /** When the members were emailed about the submission (claimed before sending, so it goes out once). */
    submissionNotifiedAt: timestamp("submission_notified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("attempts_workspace_id_idx").on(t.workspaceId),
    index("attempts_invitation_id_idx").on(t.invitationId),
    uniqueIndex("attempts_one_active").on(t.invitationId).where(sql`${t.status} = 'in_progress'`),
  ],
);

/** One decision per attempt: saving again overwrites it, clearing deletes the row. */
export const reviews = pgTable(
  "reviews",
  {
    attemptId: uuid("attempt_id")
      .primaryKey()
      .references(() => attempts.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    decision: text("decision", { enum: ["advance", "hold", "reject"] }).notNull(),
    note: text("note").notNull().default(""),
    decidedBy: uuid("decided_by")
      .notNull()
      .references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("reviews_workspace_id_idx").on(t.workspaceId)],
);

/** The UTC days on which a member used the app: one row per workspace and day (the funnel's "active in week N"). */
export const workspaceActivity = pgTable(
  "workspace_activity",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    day: date("day", { mode: "string" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.day] })],
);

/**
 * What people did, for the platform admin's activity log and "last week" charts. Only the platform admin reads it;
 * any request may add a row. It never holds a candidate's name or email: candidates appear only as a count of one.
 * Kept 3 months (the sweep deletes older rows). No foreign keys, so a row outlives a deleted user or company.
 */
export const platformEvents = pgTable(
  "platform_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    kind: text("kind").notNull(),
    /** Who did it; null when unknown (backfilled rows). */
    userId: uuid("user_id"),
    /** The company it happened in; for a platform action, the company acted on. */
    workspaceId: uuid("workspace_id"),
    /** The project's name at the time, when the event concerns a project. */
    projectName: text("project_name"),
    /** A short value that completes the sentence (a decision, a role, a project action); never personal data. */
    detail: text("detail"),
  },
  (t) => [index("platform_events_at_idx").on(t.at)],
);

/**
 * An invitation from the Vettora operator to a company to create its own organization. The emailed link carries a MAC
 * over the row id (company-invites.ts). No foreign keys: rows outlive the operator's user or a deleted workspace
 * until the sweep deletes them, 3 months after they were accepted, cancelled or expired.
 */
export const companyInvitations = pgTable(
  "company_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: citext("email").notNull(),
    /** First name for the greeting; "" means "Hi there,". */
    contactName: text("contact_name").notNull().default(""),
    companyName: text("company_name").notNull(),
    invitedBy: uuid("invited_by"),
    createdAt: createdAt(),
    /** When the last email went out; null after a failed send. */
    sentAt: timestamp("sent_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    /** The organization created through the link. */
    workspaceId: uuid("workspace_id"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    // One open invitation per address; inviting again updates it.
    uniqueIndex("company_invitations_open_email").on(t.email).where(sql`${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL`),
  ],
);

/**
 * A company invited to Vettora by another one (referrals/service.ts): by email (email set, until the sweep deletes an
 * unanswered row after 3 months) or through the referral link (email null). Both companies get credits when the
 * invited one has its first candidate assessed. No foreign keys, so a row outlives either company.
 */
export const referrals = pgTable(
  "referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referrerWorkspaceId: uuid("referrer_workspace_id").notNull(),
    /** The address a member emailed the invitation to; null for a sign-up through the link alone. */
    email: citext("email"),
    invitedBy: uuid("invited_by"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    referredWorkspaceId: uuid("referred_workspace_id"),
    /** The invited company's name when it signed up. */
    companyName: text("company_name"),
    signedUpAt: timestamp("signed_up_at", { withTimezone: true }),
    rewardedAt: timestamp("rewarded_at", { withTimezone: true }),
    /** When the referrer's share was settled (paid, or nothing left under the limit); null while it waits for the
     * referrer to qualify (referrals/service.ts payReferrer). */
    referrerPaidAt: timestamp("referrer_paid_at", { withTimezone: true }),
    /** Credits the referrer got for this one: 10, fewer near the referral limit. */
    referrerCredits: integer("referrer_credits").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("referrals_referrer_idx").on(t.referrerWorkspaceId),
    uniqueIndex("referrals_referred").on(t.referredWorkspaceId),
    uniqueIndex("referrals_referrer_email").on(t.referrerWorkspaceId, t.email),
  ],
);
