import { and, eq } from "drizzle-orm";
import { DEFAULT_PRIVACY_NOTICE } from "../attempts/service.js";
import { withWorkspace, type Db, type Tx } from "../db/client.js";
import { memberships, workspaces } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { NOT_ADMIN, roleOf, type Role } from "../http/session.js";
import { logoUrl, parseLogo, type StoredLogo } from "./logo.js";

export type WorkspaceSettings = {
  name: string;
  brandColor: string;
  logoUrl: string | null;
  /** "" means the default notice. */
  privacyNotice: string;
  defaultPrivacyNotice: string;
  retentionMonths: number;
  isOwner: boolean;
  role: Role;
  /** The caller's own switch for the submission emails. */
  notifySubmissions: boolean;
};

export type SettingsPatch = Partial<Pick<WorkspaceSettings, "name" | "brandColor" | "privacyNotice" | "retentionMonths">>;

async function read(tx: Tx, workspaceId: string, userId: string): Promise<WorkspaceSettings> {
  const [row] = await tx
    .select({
      workspace: workspaces,
      isOwner: memberships.isOwner,
      role: memberships.role,
      notifySubmissions: memberships.notifySubmissions,
    })
    .from(workspaces)
    .innerJoin(memberships, and(eq(memberships.workspaceId, workspaces.id), eq(memberships.userId, userId)))
    .where(eq(workspaces.id, workspaceId));
  if (!row) throw new HttpError(403, "Not a member of this organization");
  const w = row.workspace;
  return {
    name: w.name,
    brandColor: w.brandColor,
    logoUrl: logoUrl(workspaceId, w.logo as StoredLogo | null),
    privacyNotice: w.privacyNotice,
    defaultPrivacyNotice: DEFAULT_PRIVACY_NOTICE,
    retentionMonths: w.retentionMonths,
    isOwner: row.isOwner,
    role: roleOf(row),
    notifySubmissions: row.notifySubmissions,
  };
}

export function getSettings(db: Db, workspaceId: string, userId: string): Promise<WorkspaceSettings> {
  return withWorkspace(db, workspaceId, (tx) => read(tx, workspaceId, userId));
}

type Change = () => Partial<typeof workspaces.$inferInsert>;

/** Checks the caller may act, then applies one change to the workspace row; returns the settings after it. */
function changeAs(
  db: Db,
  workspaceId: string,
  userId: string,
  allowed: (role: Role) => boolean,
  denied: string,
  change: Change,
): Promise<WorkspaceSettings> {
  return withWorkspace(db, workspaceId, async (tx) => {
    if (!allowed((await read(tx, workspaceId, userId)).role)) throw new HttpError(403, denied);
    const set = change();
    if (Object.keys(set).length > 0) await tx.update(workspaces).set(set).where(eq(workspaces.id, workspaceId));
    return read(tx, workspaceId, userId);
  });
}

/** For what only the owner may change. */
export const asOwner = (db: Db, workspaceId: string, userId: string, change: Change) =>
  changeAs(db, workspaceId, userId, (role) => role === "owner", "Only the owner can do this.", change);

/** For what the owner and the admins may change. */
export const asAdmin = (db: Db, workspaceId: string, userId: string, change: Change) =>
  changeAs(db, workspaceId, userId, (role) => role !== "member", NOT_ADMIN, change);

export const updateSettings = (db: Db, workspaceId: string, userId: string, patch: SettingsPatch) =>
  asAdmin(db, workspaceId, userId, () => patch);

/** Any member switches their own submission emails. */
export async function setNotifications(
  db: Db,
  workspaceId: string,
  userId: string,
  submissions: boolean,
): Promise<{ submissions: boolean }> {
  const [row] = await withWorkspace(db, workspaceId, (tx) =>
    tx
      .update(memberships)
      .set({ notifySubmissions: submissions })
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
      .returning({ submissions: memberships.notifySubmissions }),
  );
  if (!row) throw new HttpError(403, "Not a member of this organization");
  return row;
}

export type LogoUpload = { dataUrl: string; width: number; height: number };

export const setLogo = (db: Db, workspaceId: string, userId: string, upload: LogoUpload) =>
  asAdmin(db, workspaceId, userId, () => ({ logo: parseLogo(upload.dataUrl, upload.width, upload.height) }));

export const removeLogo = (db: Db, workspaceId: string, userId: string) =>
  asAdmin(db, workspaceId, userId, () => ({ logo: null }));

/**
 * The public logo of an active workspace when `hash` names the current file. Read inside that one
 * workspace's RLS context; a blocked company's logo is not served (a deleted one has none).
 */
export async function findLogo(db: Db, workspaceId: string, hash: string): Promise<StoredLogo | null> {
  const [row] = await withWorkspace(db, workspaceId, (tx) =>
    tx
      .select({ logo: workspaces.logo })
      .from(workspaces)
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.status, "active"))),
  );
  const logo = row?.logo as StoredLogo | null | undefined;
  return logo && logo.hash === hash ? logo : null;
}
