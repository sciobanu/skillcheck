import { linkSecrets } from "../candidates/links.js";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { DEFAULT_PRIVACY_NOTICE } from "../attempts/service.js";
import { withUser } from "../db/client.js";
import { memberships, users, workspaces } from "../db/schema.js";
import { errorReport } from "../http/logging.js";
import { clearSession, isPlatformAdmin, issueSession, organizationsRequiring, platformMfaState, requireUser, roleOf } from "../http/session.js";
import { acceptCompanyInvite } from "../platform/company-invites.js";
import { recordEvent } from "../platform/events.js";
import { recordReferralSignUp, REFERRAL_CODE } from "../referrals/service.js";
import { logoUrl, type StoredLogo } from "../workspaces/logo.js";
import {
  checkCredentials,
  confirmPasswordReset,
  requestPasswordReset,
  resendVerification,
  sendVerificationEmail,
  signUp,
  verifyEmailToken,
  type AuthDeps,
} from "./service.js";

export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// No control characters (CR/LF would reach mail subjects), and no web addresses: names appear in emails to other
// people (a company inviting candidates, a member inviting a colleague), where a link would read as ours.
export const NO_ADDRESS = /:\/\/|\bwww\./i;
export const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((v) => !/\p{Cc}/u.test(v), "must not contain control characters")
  .refine((v) => !NO_ADDRESS.test(v), "must not contain a web address");
export const password = z.string().min(10).max(200);
export const token = z.string().min(1).max(200);

export function registerAuthRoutes(app: FastifyInstance): void {
  const deps = (): AuthDeps => ({
    db: app.db,
    mailer: app.mailer,
    appUrl: app.config.appUrl,
    now: app.now,
  });
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    "/api/auth/signup",
    {
      schema: {
        body: z.object({
          companyName: name,
          name,
          email,
          password,
          acceptDpa: z.literal(true, "Accept the data-processing agreement to sign up."),
          /** A company invitation link's token (/signup?invite=…). */
          invite: token.optional(),
          /** A referral link's code (/signup?ref=…): the referring company gets credits once this one is assessed. */
          ref: z.string().regex(REFERRAL_CODE).optional(),
        }),
      },
    },
    async (req, reply) => {
      const d = deps();
      const { userId, workspaceId } = await signUp(d, req.body);
      // Signing up with the invited address proves it: the link reached that inbox, so no verification email.
      const invited =
        req.body.invite !== undefined &&
        (await acceptCompanyInvite(
          { db: app.db, linkSecrets: linkSecrets(app.config), now: app.now },
          req.body.invite,
          req.body.email,
          workspaceId,
        ));
      if (invited) await app.db.update(users).set({ emailVerifiedAt: new Date(app.now()) }).where(eq(users.id, userId));
      await issueSession(reply, userId, workspaceId);
      await recordEvent(app.db, req.log, {
        kind: "account.signed_up",
        at: app.now(),
        userId,
        workspaceId,
        detail: invited ? "invited" : null,
      });
      if (req.body.ref !== undefined) {
        try {
          const referrer = await recordReferralSignUp(
            app.db,
            req.body.ref,
            { workspaceId, companyName: req.body.companyName, email: req.body.email },
            app.now(),
          );
          // The joining company's name only (the operator invites companies by name too), never the address.
          if (referrer) {
            await recordEvent(app.db, req.log, {
              kind: "referral.joined",
              at: app.now(),
              userId,
              workspaceId: referrer,
              detail: req.body.companyName,
            });
          }
        } catch (err) {
          // The account exists and is signed in; a referral that couldn't be recorded must not fail it.
          req.log.error(errorReport(err), "failed to record referral");
        }
      }
      if (!invited) {
        try {
          if ((await sendVerificationEmail(d, userId, req.body.email)) === "ceiling") {
            req.log.error("daily ceiling for sign-in emails reached");
          }
        } catch (err) {
          // The account exists and is signed in; a failed mail must not turn that into an error.
          req.log.error(errorReport(err), "failed to send verification email");
        }
      }
      return reply.code(201).send({ userId, workspaceId });
    },
  );

  r.post("/api/auth/verify", { schema: { body: z.object({ token }) } }, async (req, reply) => {
    const userId = await verifyEmailToken(deps(), req.body.token, req.user?.id ?? null);
    if (userId) await recordEvent(app.db, req.log, { kind: "account.verified", at: app.now(), userId });
    return reply.code(200).send({ ok: true });
  });

  r.post("/api/auth/verify/resend", { preHandler: requireUser }, async (req, reply) => {
    const sent = await resendVerification(deps(), req.user!.id);
    return reply.code(sent ? 202 : 200).send({ ok: true });
  });

  r.post(
    "/api/auth/signin",
    { schema: { body: z.object({ email, password: z.string().min(1).max(200) }) } },
    async (req, reply) => {
      // A session still waiting for its 2FA code doesn't count as signed in: it gets the sign-in wait like anyone.
      const signedInAs = req.twoFactor === "ok" ? (req.user?.id ?? null) : null;
      const { userId, workspaceId } = await checkCredentials(deps(), req.body.email, req.body.password, signedInAs);
      await issueSession(reply, userId, workspaceId);
      await recordEvent(app.db, req.log, { kind: "account.signed_in", at: app.now(), userId, workspaceId });
      return reply.code(200).send({ ok: true });
    },
  );

  r.post("/api/auth/signout", async (_req, reply) => {
    await clearSession(reply);
    return reply.code(204).send();
  });

  r.post("/api/auth/password-reset/request", { schema: { body: z.object({ email }) } }, async (req, reply) => {
    await requestPasswordReset(
      deps(),
      req.body.email,
      (err) => req.log.error(errorReport(err), "failed to send reset email"),
      (claim) => {
        if (claim === "ceiling") req.log.error("daily ceiling for sign-in emails reached");
      },
    );
    return reply.code(202).send({ ok: true });
  });

  r.post(
    "/api/auth/password-reset/confirm",
    { schema: { body: z.object({ token, password }) } },
    async (req, reply) => {
      const { userId, workspaceId } = await confirmPasswordReset(deps(), req.body.token, req.body.password);
      await recordEvent(app.db, req.log, { kind: "account.password_reset", at: app.now(), userId, workspaceId });
      // Every session of this user is gone; the new cookie replaces any existing one.
      await issueSession(reply, userId, workspaceId);
      return reply.code(200).send({ ok: true });
    },
  );

  app.get("/api/me", { preHandler: requireUser }, async (req) => {
    const user = req.user!;
    const [row] = await app.db.select().from(users).where(eq(users.id, user.id));
    const twoFactor = {
      state: req.twoFactor,
      on: !!row?.totpEnabledAt,
      since: row?.totpEnabledAt?.toISOString() ?? null,
      backupCodesLeft: row?.totpBackupCodes?.length ?? 0,
      /** The user's organizations that require 2FA (it can't be turned off while there are any). */
      requiredBy: req.twoFactor === "code" ? [] : await organizationsRequiring(app.db, user.id),
    };
    const me = { id: user.id, name: user.name, email: user.email, emailVerified: !!row?.emailVerifiedAt };
    // Before the sign-in code, the password alone shows nothing about the person's organizations.
    if (req.twoFactor === "code") {
      return { user: me, workspaces: [], currentWorkspaceId: null, platformAdmin: false, platformMfa: null, blockedOwned: [], twoFactor };
    }
    const list = await withUser(app.db, user.id, (tx) =>
      tx
        .select({
          id: workspaces.id,
          name: workspaces.name,
          isOwner: memberships.isOwner,
          role: memberships.role,
          privacyNotice: workspaces.privacyNotice,
          brandColor: workspaces.brandColor,
          logo: workspaces.logo,
          dpaAcceptedAt: workspaces.dpaAcceptedAt,
        })
        .from(memberships)
        .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
        .where(and(eq(memberships.userId, user.id), eq(workspaces.status, "active")))
        .orderBy(asc(memberships.createdAt)),
    );
    // A blocked company's owner can still erase its candidates (the company stays the data controller).
    const blockedOwned = await withUser(app.db, user.id, (tx) =>
      tx
        .select({ id: workspaces.id, name: workspaces.name })
        .from(memberships)
        .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
        .where(and(eq(memberships.userId, user.id), eq(memberships.isOwner, true), eq(workspaces.status, "blocked")))
        .orderBy(asc(memberships.createdAt)),
    );
    return {
      user: me,
      // The notice candidates are shown (the default when the workspace has none): the preview shows it too.
      workspaces: list.map(({ logo, dpaAcceptedAt, ...w }) => ({
        ...w,
        role: roleOf(w),
        dpaAccepted: dpaAcceptedAt !== null,
        privacyNotice: w.privacyNotice || DEFAULT_PRIVACY_NOTICE,
        logoUrl: logoUrl(w.id, logo as StoredLogo | null),
      })),
      currentWorkspaceId: req.workspaceId,
      platformAdmin: await isPlatformAdmin(app, user),
      /** For the operator: "ok" once this session entered an authenticator code, else "code" or "setup". */
      platformMfa: await platformMfaState(req),
      blockedOwned,
      twoFactor,
    };
  });
}
