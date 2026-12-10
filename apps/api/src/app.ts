import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import type { Mailer } from "./email/mailer.js";
import { registerErrorHandling } from "./http/errors.js";
import { loggerOptions } from "./http/logging.js";
import { registerAttemptRoutes } from "./attempts/routes.js";
import { registerAuthRoutes } from "./auth/routes.js";
import { registerWeb } from "./http/web.js";
import { registerSession } from "./http/session.js";
import { registerCandidateRoutes } from "./candidates/routes.js";
import { registerEvaluationRoutes } from "./evaluations/routes.js";
import { registerPlatformRoutes } from "./platform/routes.js";
import { registerProjectRoutes } from "./projects/routes.js";
import { registerReferralRoutes } from "./referrals/routes.js";
import { registerUsageRoutes } from "./usage/routes.js";
import { registerWorkspaceRoutes } from "./workspaces/routes.js";

export interface AppDeps {
  db: Db;
  mailer: Mailer;
  config: Config;
  /** Clock in epoch milliseconds; injectable for tests. */
  now?: () => number;
  /** true: JSON logs for Cloud Logging on stdout; a destination: the same lines written there (tests). */
  logger?: boolean | { destination: NodeJS.WritableStream };
}

declare module "fastify" {
  interface FastifyInstance {
    mailer: Mailer;
  }
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { db, mailer, config } = deps;
  // Fastify 5 treats a numeric trustProxy as "trust nothing", so express the hop
  // count as a function: trust the first `trustProxy` addresses from the socket.
  const hops = config.trustProxy;
  const app = Fastify({
    logger: deps.logger ? loggerOptions(deps.logger === true ? undefined : deps.logger.destination) : false,
    trustProxy: hops > 0 ? (_addr: string, i: number) => i < hops : false,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.decorate("db", db);
  app.decorate("mailer", mailer);
  app.decorate("config", config);
  app.decorate("now", deps.now ?? Date.now);

  registerErrorHandling(app);

  app.register(cookie, { secret: config.sessionSecret });
  // Registered as a hook (not the plugin's route-level mode) so that routes added
  // later, including by tests, are covered too.
  app.register(rateLimit, { global: false });
  app.after(() => {
    app.addHook(
      "onRequest",
      app.rateLimit({
        max: config.authRateLimitPerMin,
        timeWindow: "1 minute",
        allowList: (req) => !(req.routeOptions.url ?? "").startsWith("/api/auth/"),
        errorResponseBuilder: (_req, ctx) => ({
          statusCode: ctx.statusCode,
          error: "Too Many Requests",
          message: "Too many requests, try again later",
        }),
      }),
    );
  });
  registerSession(app);

  registerAuthRoutes(app);
  registerWorkspaceRoutes(app);
  registerProjectRoutes(app);
  registerCandidateRoutes(app);
  registerAttemptRoutes(app);
  registerEvaluationRoutes(app);
  registerUsageRoutes(app);
  registerReferralRoutes(app);
  registerPlatformRoutes(app);
  app.get("/api/health", async () => ({ ok: true }));
  if (config.webDist) registerWeb(app, config.webDist);

  return app;
}
