import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import type { Mailer } from "./email/mailer.js";
import { registerErrorHandling } from "./http/errors.js";
import { registerAuthRoutes } from "./auth/routes.js";
import { registerSession } from "./http/session.js";
import { registerWorkspaceRoutes } from "./workspaces/routes.js";

export interface AppDeps {
  db: Db;
  mailer: Mailer;
  config: Config;
  /** Clock in epoch milliseconds; injectable for tests. */
  now?: () => number;
  logger?: boolean;
}

declare module "fastify" {
  interface FastifyInstance {
    mailer: Mailer;
  }
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { db, mailer, config } = deps;
  const app = Fastify({ logger: deps.logger ?? false });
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
  app.get("/api/health", async () => ({ ok: true }));

  return app;
}
