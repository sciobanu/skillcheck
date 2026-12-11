import { and, asc, eq, or } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { checkCode, OWN_2FA_FIRST } from "../auth/two-factor.js";
import { withWorkspace, type Db } from "../db/client.js";
import { memberships, users, workspaces } from "../db/schema.js";
import { twoFactorRequirement } from "../email/templates.js";
import { HttpError } from "../http/errors.js";
import { NOT_ADMIN, roleOf, type Role } from "../http/session.js";
import { recordEvent } from "../platform/events.js";

export type TwoFactorPerson = { userId: string; name: string; role: Role; on: boolean };
export type TwoFactorPolicy = {
  required: boolean;
  /** When the requirement was turned on, and by whom (null when the person left). */
  since: string | null;
  byName: string | null;
  /** Everyone in the organization, with whether their 2FA is on. */
  people: TwoFactorPerson[];
};

/** The organization's 2FA requirement and who has 2FA on; for owners and admins (Settings › Security). */
export async function getTwoFactorPolicy(db: Db, workspaceId: string): Promise<TwoFactorPolicy> {
  return withWorkspace(db, workspaceId, async (tx) => {
    const [w] = await tx
      .select({ at: workspaces.requireTwoFactorAt, by: workspaces.requireTwoFactorBy })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    const rows = await tx
      .select({ userId: users.id, name: users.name, isOwner: memberships.isOwner, role: memberships.role, on: users.totpEnabledAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId))
      .orderBy(asc(memberships.createdAt));
    const people = rows.map((r) => ({ userId: r.userId, name: r.name, role: roleOf(r), on: r.on !== null }));
    return {
      required: !!w?.at,
      since: w?.at?.toISOString() ?? null,
      byName: (w?.by && rows.find((r) => r.userId === w.by)?.name) || null,
      people,
    };
  });
}

/**
 * Turns the requirement on or off. The caller must be an owner or admin with their own 2FA on, and confirms with a
 * current code (so a stolen session can't change it). Owners and admins get an email; the platform log records it.
 */
export async function setTwoFactorRequirement(
  app: FastifyInstance,
  req: FastifyRequest,
  required: boolean,
  code: string,
): Promise<TwoFactorPolicy> {
  const workspaceId = req.workspaceId!;
  const user = req.user!;
  const [me] = await app.db.select({ on: users.totpEnabledAt }).from(users).where(eq(users.id, user.id));
  if (!me?.on) throw new HttpError(409, OWN_2FA_FIRST, { ownTwoFactor: false });
  await checkCode(app, user.id, code, { backup: true });
  const now = app.now();
  const notify = await withWorkspace(app.db, workspaceId, async (tx) => {
    const [mine] = await tx
      .select({ isOwner: memberships.isOwner, role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, user.id)));
    if (!mine || roleOf(mine) === "member") throw new HttpError(403, NOT_ADMIN);
    const [w] = await tx.select().from(workspaces).where(eq(workspaces.id, workspaceId)).for("update");
    if (!w || !!w.requireTwoFactorAt === required) return null;
    await tx
      .update(workspaces)
      .set(required ? { requireTwoFactorAt: new Date(now), requireTwoFactorBy: user.id } : { requireTwoFactorAt: null, requireTwoFactorBy: null })
      .where(eq(workspaces.id, workspaceId));
    const admins = await tx
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.workspaceId, workspaceId), or(eq(memberships.isOwner, true), eq(memberships.role, "admin"))));
    return { name: w.name, emails: admins.map((a) => a.email) };
  });
  if (notify) {
    await recordEvent(app.db, req.log, {
      kind: "member.2fa_required",
      at: now,
      userId: user.id,
      workspaceId,
      detail: required ? "on" : "off",
    });
    const mail = twoFactorRequirement(notify.name, user.name, required, `${app.config.appUrl}/app/settings`);
    // One failed send must not stop the others; only the error code is logged, never the address.
    for (const to of notify.emails) {
      try {
        await app.mailer.send({ to, ...mail });
      } catch (err) {
        const { code: errCode, responseCode } = err as { code?: unknown; responseCode?: unknown };
        req.log.error({ code: errCode, responseCode, workspaceId }, "2FA requirement email failed");
      }
    }
  }
  return getTwoFactorPolicy(app.db, workspaceId);
}
