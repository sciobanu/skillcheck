import type { FastifyInstance } from "fastify";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Refuses changes sent from another site (cross-site request forgery), on top of the SameSite=Lax session cookie.
 * Browsers send Origin with every cross-site POST, PUT, PATCH and DELETE; clients without it (tests, the scheduler)
 * are not browsers and carry no one's cookie by accident.
 * Also marks every API answer as not to be stored, unless the route set its own caching.
 */
export function registerCrossSiteGuard(app: FastifyInstance, appUrl: string): void {
  const appOrigin = new URL(appUrl).origin;
  app.addHook("onRequest", async (req, reply) => {
    if (SAFE.has(req.method)) return;
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== appOrigin) {
      return reply.code(403).send({ error: "This request came from another site and was refused." });
    }
  });
  app.addHook("onSend", async (req, reply) => {
    if (req.url.startsWith("/api/") && !reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
  });
}
