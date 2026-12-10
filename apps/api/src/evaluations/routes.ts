import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { withWorkspace, type Tx } from "../db/client.js";
import { requireMember } from "../http/session.js";
import { recordEvent } from "../platform/events.js";
import { clearReview, getEvaluation, listEvaluations, saveReview } from "./service.js";

const MAX_NOTE = 2000;

// Any string: a malformed id is answered 404 by the service, like a missing one.
const projectParams = z.object({ projectId: z.string() });
const attemptParams = z.object({ attemptId: z.string() });
const reviewBody = z.object({
  decision: z.enum(["advance", "hold", "reject"]),
  note: z.string().trim().max(MAX_NOTE),
});

export function registerEvaluationRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = { preHandler: requireMember };
  const inWorkspace = <T>(workspaceId: string | null | undefined, fn: (tx: Tx) => Promise<T>) =>
    withWorkspace(app.db, workspaceId!, fn);

  r.get("/api/projects/:projectId/evaluations", { ...member, schema: { params: projectParams } }, async (req) =>
    inWorkspace(req.workspaceId, (tx) => listEvaluations(tx, req.params.projectId, app.now())),
  );

  r.get("/api/evaluations/:attemptId", { ...member, schema: { params: attemptParams } }, async (req) =>
    inWorkspace(req.workspaceId, (tx) => getEvaluation(tx, req.params.attemptId, app.now())),
  );

  r.put(
    "/api/evaluations/:attemptId/review",
    { ...member, schema: { params: attemptParams, body: reviewBody } },
    async (req) => {
      const review = await inWorkspace(req.workspaceId, (tx) =>
        saveReview(tx, req.workspaceId!, req.user!.id, req.params.attemptId, app.now(), req.body),
      );
      await recordEvent(app.db, req.log, {
        kind: "evaluation.decided",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        attemptId: req.params.attemptId,
        detail: req.body.decision,
      });
      return review;
    },
  );

  r.delete("/api/evaluations/:attemptId/review", { ...member, schema: { params: attemptParams } }, async (req, reply) => {
    await inWorkspace(req.workspaceId, (tx) => clearReview(tx, req.params.attemptId));
    return reply.code(204).send();
  });
}
