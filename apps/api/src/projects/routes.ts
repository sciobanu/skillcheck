import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { withWorkspace, type Tx } from "../db/client.js";
import { requireMember } from "../http/session.js";
import {
  createProject,
  deleteProject,
  duplicateProject,
  getProject,
  listProjects,
  MAX_NAME,
  updateProject,
} from "./service.js";

const nameField = z.string().trim().min(1).max(MAX_NAME);
const description = z.string().trim().max(300);
const welcome = z.string().trim().max(600);
// Any string: a malformed id is answered 404 by the service, like a missing project.
const params = z.object({ projectId: z.string() });

export function registerProjectRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = { preHandler: requireMember };
  const inWorkspace = <T>(workspaceId: string | null | undefined, fn: (tx: Tx) => Promise<T>) =>
    withWorkspace(app.db, workspaceId!, fn);

  r.get("/api/projects", member, async (req) => inWorkspace(req.workspaceId, (tx) => listProjects(tx)));

  r.post(
    "/api/projects",
    { ...member, schema: { body: z.object({ name: nameField, description: description.optional(), welcome: welcome.optional() }) } },
    async (req, reply) => {
      const project = await inWorkspace(req.workspaceId, (tx) =>
        createProject(tx, req.workspaceId!, app.now(), req.body),
      );
      return reply.code(201).send(project);
    },
  );

  r.get("/api/projects/:projectId", { ...member, schema: { params } }, async (req) =>
    inWorkspace(req.workspaceId, (tx) => getProject(tx, req.params.projectId)),
  );

  r.patch(
    "/api/projects/:projectId",
    {
      ...member,
      schema: {
        params,
        body: z.object({
          name: nameField.optional(),
          description: description.optional(),
          welcome: welcome.optional(),
          archived: z.boolean().optional(),
        }),
      },
    },
    async (req) => inWorkspace(req.workspaceId, (tx) => updateProject(tx, req.params.projectId, req.body)),
  );

  r.post("/api/projects/:projectId/duplicate", { ...member, schema: { params } }, async (req, reply) => {
    const project = await inWorkspace(req.workspaceId, (tx) => duplicateProject(tx, req.params.projectId, app.now()));
    return reply.code(201).send(project);
  });

  r.delete("/api/projects/:projectId", { ...member, schema: { params } }, async (req, reply) => {
    await inWorkspace(req.workspaceId, (tx) => deleteProject(tx, req.params.projectId));
    return reply.code(204).send();
  });
}
