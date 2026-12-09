import type { FastifyInstance } from "fastify";
import { withWorkspace } from "../db/client.js";
import { requireMember } from "../http/session.js";
import { getUsage } from "./service.js";

export function registerUsageRoutes(app: FastifyInstance): void {
  app.get("/api/usage", { preHandler: requireMember }, async (req) =>
    withWorkspace(app.db, req.workspaceId!, (tx) => getUsage(tx, req.workspaceId!, app.now())),
  );
}
