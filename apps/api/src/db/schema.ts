import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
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
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: citext("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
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
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    // At most one owner per workspace; the handover clears the old owner before setting the new one.
    uniqueIndex("memberships_one_owner").on(t.workspaceId).where(sql`${t.isOwner}`),
  ],
);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  currentWorkspaceId: uuid("current_workspace_id").references(() => workspaces.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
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
    archived: boolean("archived").notNull().default(false),
    assessment: jsonb("assessment"),
    fileName: text("file_name"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("projects_workspace_id_idx").on(t.workspaceId)],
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
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.month] })],
);
