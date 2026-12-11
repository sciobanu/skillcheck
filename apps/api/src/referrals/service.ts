import { and, count, desc, eq, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { withContext, withPlatform, withWorkspace, type Db, type Tx } from "../db/client.js";
import { memberships, referrals, users, workspaces } from "../db/schema.js";
import { referralInvite } from "../email/templates.js";
import type { Mailer } from "../email/mailer.js";
import { HttpError } from "../http/errors.js";

/** Credits each company gets when the invited one has its first candidate assessed. */
export const REFERRAL_CREDITS = 10;
/** The most credits one company can earn by inviting others. */
export const REFERRAL_CREDIT_LIMIT = 100;
/** Invitation emails a company can send in a calendar month (UTC). */
export const REFERRAL_EMAILS_PER_MONTH = 20;
/** Abuse limits: a company sends one email a minute; an address gets one in 30 days; all companies send 200 a day. */
export const REFERRAL_EMAIL_INTERVAL_MS = 60_000;
export const REFERRAL_RECIPIENT_DAYS = 30;
export const REFERRAL_EMAILS_PER_DAY = 200;
/** Unanswered email invitations are deleted after this many months (the address is personal data). */
export const REFERRAL_RETENTION_MONTHS = 3;
/** A referrer is paid only once its company is this old and has assessed a candidate itself (no throwaway accounts). */
export const REFERRER_MIN_AGE_DAYS = 14;

export const REFERRAL_CODE = /^[0-9a-f]{10}$/;

export type ReferralStatus = "invited" | "signed_up" | "earned";

export type ReferralRow = {
  id: string;
  /** The company's name once it signed up, else the invited address. */
  name: string;
  status: ReferralStatus;
  /** When it was sent, signed up or earned, matching the status. */
  at: number;
  /** Credits this company got for it. */
  credits: number;
};

export type ReferralOverview = {
  code: string;
  credits: number;
  /** Credits earned by inviting others, out of REFERRAL_CREDIT_LIMIT. */
  earned: number;
  limit: number;
  perReferral: number;
  joined: number;
  invited: number;
  emailsLeft: number;
  rows: ReferralRow[];
  /** Set when this company joined through another one's referral. */
  joinedThrough: { rewarded: boolean } | null;
};

const monthStart = (now: number) => {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};

/** Runs `fn` with the RLS context switched to another workspace, then switches back (same transaction). */
async function asWorkspace<T>(tx: Tx, workspaceId: string, back: string, fn: () => Promise<T>): Promise<T> {
  await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
  try {
    return await fn();
  } finally {
    await tx.execute(sql`select set_config('app.workspace_id', ${back}, true)`);
  }
}

/** The active company a referral code belongs to; the code opens only that row. */
export async function findReferrer(db: Db, code: string): Promise<{ id: string; name: string } | null> {
  if (!REFERRAL_CODE.test(code)) return null;
  return withContext(db, {}, async (tx) => {
    await tx.execute(sql`select set_config('app.referral_code', ${code}, true)`);
    const [w] = await tx
      .select({ id: workspaces.id, name: workspaces.name })
      .from(workspaces)
      .where(and(eq(workspaces.referralCode, code), eq(workspaces.status, "active")));
    return w ?? null;
  });
}

/**
 * Records that a company signed up through a referral link. An emailed invitation to the same address becomes the
 * signed-up row; otherwise a new row is added. Returns the referrer's id, or null when the code is unknown.
 */
export async function recordReferralSignUp(
  db: Db,
  code: string,
  joined: { workspaceId: string; companyName: string; email: string },
  now: number,
): Promise<string | null> {
  const referrer = await findReferrer(db, code);
  if (!referrer || referrer.id === joined.workspaceId) return null;
  const at = new Date(now);
  await withWorkspace(db, referrer.id, async (tx) => {
    const set = { referredWorkspaceId: joined.workspaceId, companyName: joined.companyName, signedUpAt: at };
    const updated = await tx
      .update(referrals)
      // The address is not needed once the company has joined: its name is shown instead.
      .set({ ...set, email: null })
      .where(
        and(
          eq(referrals.referrerWorkspaceId, referrer.id),
          eq(referrals.email, joined.email),
          isNull(referrals.referredWorkspaceId),
        ),
      )
      .returning({ id: referrals.id });
    if (updated.length === 0) await tx.insert(referrals).values({ referrerWorkspaceId: referrer.id, ...set });
  });
  return referrer.id;
}

/**
 * Pays the referral of a company whose first candidate was just assessed: REFERRAL_CREDITS to it, and up to
 * REFERRAL_CREDITS to the company that invited it while that one is under REFERRAL_CREDIT_LIMIT and active. Runs in the
 * invited company's workspace transaction; pays once (the rewarded_at claim). Returns whether it paid.
 */
export async function rewardReferral(tx: Tx, workspaceId: string, now: number): Promise<boolean> {
  const [w] = await tx
    .select({ assessed: workspaces.firstAssessedAt })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!w?.assessed) return false;
  const [claimed] = await tx
    .update(referrals)
    .set({ rewardedAt: new Date(now) })
    .where(
      and(eq(referrals.referredWorkspaceId, workspaceId), isNotNull(referrals.signedUpAt), isNull(referrals.rewardedAt)),
    )
    .returning({ id: referrals.id, referrer: referrals.referrerWorkspaceId });
  if (!claimed) return false;
  await tx
    .update(workspaces)
    .set({ credits: sql`${workspaces.credits} + ${REFERRAL_CREDITS}` })
    .where(eq(workspaces.id, workspaceId));

  await asWorkspace(tx, claimed.referrer, workspaceId, () => payReferrer(tx, claimed.id, claimed.referrer, now));
  return true;
}

/**
 * Settles the referrer's share of a rewarded referral, in the referrer's workspace context: up to REFERRAL_CREDITS
 * under REFERRAL_CREDIT_LIMIT, once its company is REFERRER_MIN_AGE_DAYS old and has assessed a candidate itself.
 * Until then the share waits (the sweep retries); a company no longer active gets nothing. Returns whether it settled.
 */
export async function payReferrer(tx: Tx, referralId: string, referrerId: string, now: number): Promise<boolean> {
  // The row lock serialises two payments to the same referrer, so the limit holds.
  const [referrer] = await tx
    .select({ status: workspaces.status, createdAt: workspaces.createdAt, assessed: workspaces.firstAssessedAt })
    .from(workspaces)
    .where(eq(workspaces.id, referrerId))
    .for("update");
  const [row] = await tx
    .select({ paid: referrals.referrerPaidAt })
    .from(referrals)
    .where(eq(referrals.id, referralId))
    .for("update");
  if (!row || row.paid) return false;
  let give = 0;
  if (referrer?.status === "active") {
    const old = referrer.createdAt.getTime() <= now - REFERRER_MIN_AGE_DAYS * 86_400_000;
    if (!old || !referrer.assessed) return false;
    const [{ earned }] = (await tx
      .select({ earned: sql<number>`coalesce(sum(${referrals.referrerCredits}), 0)::int` })
      .from(referrals)
      .where(eq(referrals.referrerWorkspaceId, referrerId))) as [{ earned: number }];
    give = Math.max(0, Math.min(REFERRAL_CREDITS, REFERRAL_CREDIT_LIMIT - earned));
  }
  if (give > 0) {
    await tx
      .update(workspaces)
      .set({ credits: sql`${workspaces.credits} + ${give}` })
      .where(eq(workspaces.id, referrerId));
  }
  await tx.update(referrals).set({ referrerCredits: give, referrerPaidAt: new Date(now) }).where(eq(referrals.id, referralId));
  return true;
}

/** Referrer shares still waiting for their referrer to qualify. Runs in the platform context. */
export async function pendingReferrerShares(tx: Tx): Promise<{ id: string; referrer: string }[]> {
  return tx
    .select({ id: referrals.id, referrer: referrals.referrerWorkspaceId })
    .from(referrals)
    .where(and(isNotNull(referrals.rewardedAt), isNull(referrals.referrerPaidAt)));
}

/**
 * rewardReferral inside a savepoint: a failure is logged and rolled back alone, so it never fails the candidate's
 * submission. The sweep pays what this missed.
 */
export async function tryRewardReferral(tx: Tx, workspaceId: string, now: number, log?: FastifyBaseLogger): Promise<void> {
  try {
    await tx.transaction((sp) => rewardReferral(sp, workspaceId, now));
  } catch (err) {
    log?.error({ code: (err as { code?: unknown }).code, workspaceId }, "referral reward failed");
  }
}

export async function referralOverview(tx: Tx, workspaceId: string, now: number): Promise<ReferralOverview> {
  const [w] = await tx
    .select({ code: workspaces.referralCode, credits: workspaces.credits })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!w) throw new HttpError(404, "Organization not found.");
  const mine = await tx
    .select()
    .from(referrals)
    .where(eq(referrals.referrerWorkspaceId, workspaceId))
    .orderBy(desc(referrals.createdAt));
  const [through] = await tx
    .select({ rewardedAt: referrals.rewardedAt })
    .from(referrals)
    .where(eq(referrals.referredWorkspaceId, workspaceId));
  const sentThisMonth = mine.filter((r) => r.sentAt && r.sentAt >= monthStart(now)).length;
  const rows: ReferralRow[] = mine.slice(0, 20).map((r) => {
    const status: ReferralStatus = r.referrerPaidAt ? "earned" : r.signedUpAt ? "signed_up" : "invited";
    const at = r.referrerPaidAt ?? r.signedUpAt ?? r.sentAt ?? r.createdAt;
    return { id: r.id, name: r.companyName ?? r.email ?? "", status, at: at.getTime(), credits: r.referrerCredits };
  });
  return {
    code: w.code,
    credits: w.credits,
    earned: mine.reduce((s, r) => s + r.referrerCredits, 0),
    limit: REFERRAL_CREDIT_LIMIT,
    perReferral: REFERRAL_CREDITS,
    joined: mine.filter((r) => r.signedUpAt).length,
    invited: mine.length,
    emailsLeft: Math.max(0, REFERRAL_EMAILS_PER_MONTH - sentThisMonth),
    rows,
    joinedThrough: through ? { rewarded: through.rewardedAt !== null } : null,
  };
}

export type ReferralDeps = { db: Db; mailer: Mailer; appUrl: string; now: () => number; log: FastifyBaseLogger };

/** Emails a referral invitation in the member's name. */
export async function sendReferralInvite(
  deps: ReferralDeps,
  input: { workspaceId: string; userId: string; email: string },
): Promise<void> {
  const now = deps.now();
  const [sender] = await deps.db.select({ verifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, input.userId));
  if (!sender?.verifiedAt) throw new HttpError(403, "Confirm your email address before inviting other companies.");
  const prepared = await withWorkspace(deps.db, input.workspaceId, async (tx) => {
    // One send at a time per company, so the minute and month limits hold under parallel requests.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.workspaceId}, 0))`);
    const [w] = await tx
      .select({ name: workspaces.name, code: workspaces.referralCode })
      .from(workspaces)
      .where(eq(workspaces.id, input.workspaceId));
    const [member] = await tx
      .select({ id: users.id })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.workspaceId, input.workspaceId), eq(users.email, input.email)));
    if (member) throw new HttpError(400, `${input.email} is already a member of ${w!.name}.`);
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(referrals)
      .where(and(eq(referrals.referrerWorkspaceId, input.workspaceId), gte(referrals.sentAt, monthStart(now))))) as [
      { n: number },
    ];
    if (n >= REFERRAL_EMAILS_PER_MONTH) {
      throw new HttpError(429, `You can send up to ${REFERRAL_EMAILS_PER_MONTH} invitations a month. Share your link instead.`);
    }
    const [mine] = await tx
      .select({ id: referrals.id })
      .from(referrals)
      .where(and(eq(referrals.referrerWorkspaceId, input.workspaceId), eq(referrals.email, input.email)));
    if (mine) throw new HttpError(409, `You've already invited ${input.email}.`);
    const [recent] = await tx
      .select({ id: referrals.id })
      .from(referrals)
      .where(and(eq(referrals.referrerWorkspaceId, input.workspaceId), gte(referrals.sentAt, new Date(now - REFERRAL_EMAIL_INTERVAL_MS + 1))));
    if (recent) throw new HttpError(429, "You can send one invitation a minute. Try again in a moment.");
    // Across companies, which RLS hides from this one: counts only, nothing else is read.
    const [{ toAddress, today }] = await withPlatform(deps.db, async (ptx) => {
      const rows = await ptx
        .select({
          toAddress: sql<number>`count(*) filter (where ${referrals.email} = ${input.email} and ${referrals.sentAt} >= ${new Date(now - REFERRAL_RECIPIENT_DAYS * 86_400_000).toISOString()})`.mapWith(Number),
          today: sql<number>`count(*) filter (where ${referrals.sentAt} >= ${new Date(now - 86_400_000).toISOString()})`.mapWith(Number),
        })
        .from(referrals);
      return rows as [{ toAddress: number; today: number }];
    });
    if (today >= REFERRAL_EMAILS_PER_DAY) {
      deps.log.error({ workspaceId: input.workspaceId }, "daily ceiling for referral emails reached");
      throw new HttpError(429, "Invitations by email are paused for today. Share your link instead.");
    }
    const [row] = await tx
      .insert(referrals)
      .values({ referrerWorkspaceId: input.workspaceId, email: input.email, invitedBy: input.userId, sentAt: new Date(now) })
      .onConflictDoNothing()
      .returning({ id: referrals.id });
    if (!row) throw new HttpError(409, `You've already invited ${input.email}.`);
    const [inviter] = await tx.select({ name: users.name }).from(users).where(eq(users.id, input.userId));
    // An address another company invited recently gets no second email; the answer is the same, so it doesn't tell
    // the member whether anyone else invited that address.
    return { id: row.id, company: w!.name, code: w!.code, inviter: inviter?.name ?? w!.name, skip: toAddress > 0 };
  });
  if (prepared.skip) return;

  const link = `${deps.appUrl}/signup?ref=${prepared.code}`;
  try {
    await deps.mailer.send({ to: input.email, ...referralInvite(prepared.inviter, prepared.company, link, deps.appUrl) });
  } catch (err) {
    const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
    deps.log.error({ code, responseCode, workspaceId: input.workspaceId }, "referral email failed");
    // Not sent: free the address and the month's count, so the member can try again.
    await withWorkspace(deps.db, input.workspaceId, (tx) => tx.delete(referrals).where(eq(referrals.id, prepared.id)));
    throw new HttpError(502, "The invitation couldn't be sent. Try again in a few minutes.");
  }
}

/** Deletes emailed invitations nobody signed up with, 3 months after they were sent. Runs in the platform context. */
export async function purgeOldReferralInvites(tx: Tx, now: number): Promise<number> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - REFERRAL_RETENTION_MONTHS);
  const gone = await tx
    .delete(referrals)
    .where(and(isNull(referrals.referredWorkspaceId), lt(referrals.createdAt, cutoff)))
    .returning({ id: referrals.id });
  return gone.length;
}

/** Companies whose referral is due but unpaid (a failed reward at submission). Runs in the platform context. */
export async function pendingReferralRewards(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ id: workspaces.id })
    .from(referrals)
    .innerJoin(workspaces, eq(workspaces.id, referrals.referredWorkspaceId))
    .where(and(isNotNull(referrals.signedUpAt), isNull(referrals.rewardedAt), isNotNull(workspaces.firstAssessedAt)));
  return rows.map((r) => r.id);
}
