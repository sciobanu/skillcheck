import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { LIMITS } from "@skillcheck/engine";
import { NO_ADDRESS } from "../auth/routes.js";
import { z } from "zod";
import { withWorkspace, type Tx } from "../db/client.js";
import { requireAdmin, requireMember } from "../http/session.js";
import {
  changeStatus,
  createFromTemplate,
  createProject,
  duplicateProject,
  editQuestion,
  getProject,
  listProjects,
  MAX_NAME,
  updateProject,
  uploadAssessment,
} from "./service.js";
import { recordEvent } from "../platform/events.js";
import { PROJECT_ACTIONS } from "./states.js";
import { templateSummaries } from "./templates.js";

// No control characters: names reach email subjects, where CR/LF could add headers.
const nameField = z
  .string()
  .trim()
  .min(1)
  .max(MAX_NAME)
  .refine((v) => !/\p{Cc}/u.test(v), "must not contain control characters")
  .refine((v) => !NO_ADDRESS.test(v), "must not contain a web address");
const description = z.string().trim().max(300);
const welcome = z.string().trim().max(600);
// Any string: a malformed id is answered 404 by the service, like a missing project.
const params = z.object({ projectId: z.string() });

const questionParams = params.extend({ questionId: z.string() });
// The engine's limits (LIMITS in validate.ts), so an edit can't make a question the upload would refuse.
const text = z.string().max(LIMITS.textLength);
const questionEdit = z.object({
  title: text,
  code: text.optional(),
  type: z.enum(["RADIO", "CHECKBOX"]),
  options: z.array(text).max(LIMITS.options),
  correctAnswers: z.array(text).max(LIMITS.options),
  points: z.number(),
  answerExplanation: text.optional(),
});
/** Real assessments are a few dozen KB; the bound keeps a crafted file from costing the server much. */
const UPLOAD_LIMIT = 200 * 1024;

export function registerProjectRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = { preHandler: requireMember };
  const admin = { preHandler: requireAdmin };
  const inWorkspace = <T>(workspaceId: string | null | undefined, fn: (tx: Tx) => Promise<T>) =>
    withWorkspace(app.db, workspaceId!, fn);

  r.get("/api/projects", member, async (req) => inWorkspace(req.workspaceId, (tx) => listProjects(tx)));

  r.post(
    "/api/projects",
    { ...member, schema: { body: z.object({ name: nameField, description: description.optional(), welcome: welcome.optional() }) } },
    async (req, reply) => {
      const project = await inWorkspace(req.workspaceId, (tx) =>
        createProject(tx, req.workspaceId!, app.now(), req.body, req.user!.id),
      );
      await recordEvent(app.db, req.log, {
        kind: "project.created",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        projectId: project.id,
      });
      return reply.code(201).send(project);
    },
  );

  r.get("/api/templates", member, async () => templateSummaries());

  r.post(
    "/api/projects/from-template",
    { ...member, schema: { body: z.object({ templateId: z.string() }) } },
    async (req, reply) => {
      const project = await inWorkspace(req.workspaceId, (tx) =>
        createFromTemplate(tx, req.workspaceId!, app.now(), req.body.templateId, req.user!.id),
      );
      await recordEvent(app.db, req.log, {
        kind: "project.created",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        projectId: project.id,
      });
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
          linkDays: z.number().int().min(1).max(90).optional(),
        }),
      },
    },
    async (req) => inWorkspace(req.workspaceId, (tx) => updateProject(tx, req.params.projectId, req.body)),
  );

  r.post("/api/projects/:projectId/duplicate", { ...member, schema: { params } }, async (req, reply) => {
    const project = await inWorkspace(req.workspaceId, (tx) => duplicateProject(tx, req.params.projectId, app.now()));
    await recordEvent(app.db, req.log, {
      kind: "project.created",
      at: app.now(),
      userId: req.user!.id,
      workspaceId: req.workspaceId!,
      projectId: project.id,
    });
    return reply.code(201).send(project);
  });

  r.post(
    "/api/projects/:projectId/status",
    { ...admin, schema: { params, body: z.object({ action: z.enum(PROJECT_ACTIONS) }) } },
    async (req) => {
      const project = await inWorkspace(req.workspaceId, (tx) =>
        changeStatus(tx, req.user!.id, req.params.projectId, req.body.action, app.now()),
      );
      await recordEvent(app.db, req.log, {
        kind: "project.status",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        projectId: req.params.projectId,
        detail: req.body.action,
      });
      return project;
    },
  );

  // The older delete route: the same soft delete as the "delete" action.
  r.delete("/api/projects/:projectId", { ...admin, schema: { params } }, async (req, reply) => {
    await inWorkspace(req.workspaceId, (tx) => changeStatus(tx, req.user!.id, req.params.projectId, "delete", app.now()));
    await recordEvent(app.db, req.log, {
      kind: "project.status",
      at: app.now(),
      userId: req.user!.id,
      workspaceId: req.workspaceId!,
      projectId: req.params.projectId,
      detail: "delete",
    });
    return reply.code(204).send();
  });

  r.put(
    "/api/projects/:projectId/assessment",
    {
      ...member,
      bodyLimit: UPLOAD_LIMIT,
      schema: { params, body: z.object({ fileName: z.string().min(1).max(200), assessment: z.unknown() }) },
    },
    async (req) => {
      const out = await inWorkspace(req.workspaceId, (tx) =>
        uploadAssessment(tx, req.params.projectId, app.now(), req.body.fileName, req.body.assessment, req.user!.id),
      );
      await recordEvent(app.db, req.log, {
        kind: "project.assessment_uploaded",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        projectId: req.params.projectId,
      });
      return out;
    },
  );

  r.put(
    "/api/projects/:projectId/questions/:questionId",
    { ...member, schema: { params: questionParams, body: questionEdit } },
    async (req) =>
      inWorkspace(req.workspaceId, (tx) =>
        editQuestion(tx, req.params.projectId, req.params.questionId, app.now(), req.body, req.user!.id),
      ),
  );
}
