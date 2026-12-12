import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  addEvents,
  beginAttempt,
  getAttempt,
  goNext,
  saveAnswers,
  setFlag,
  submitAttempt,
  takeView,
} from "./service.js";

const params = z.object({ token: z.string() });
const MAX_FIELD = 200;

export function registerAttemptRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  // Public: the personal link is the credential, so there is no session check here.
  r.get("/api/take/:token", { schema: { params } }, async (req) => takeView(app, req.params.token));

  r.post(
    "/api/take/:token/begin",
    {
      schema: {
        params,
        body: z.object({
          fields: z.array(z.string().max(MAX_FIELD, `Each answer can be at most ${MAX_FIELD} characters.`)).max(20),
          consent: z.literal(true, "Agree to the privacy notice to start."),
        }),
      },
    },
    async (req, reply) => reply.code(201).send(await beginAttempt(app, req.params.token, req.body)),
  );

  r.get("/api/take/:token/attempt", { schema: { params } }, async (req) => getAttempt(app, req.params.token));

  r.put(
    "/api/take/:token/answers",
    {
      schema: {
        params,
        body: z.object({
          sectionIndex: z.number().int().min(0),
          offline: z.boolean(),
          answers: z.record(z.string(), z.array(z.string())),
          times: z.record(z.string(), z.number()).optional(),
        }),
      },
    },
    async (req) => saveAnswers(app, req.params.token, req.body),
  );

  r.put(
    "/api/take/:token/flags",
    { schema: { params, body: z.object({ questionId: z.string(), flagged: z.boolean() }) } },
    async (req) => setFlag(app, req.params.token, req.body),
  );

  r.post(
    "/api/take/:token/events",
    {
      schema: {
        params,
        body: z.object({
          events: z
            .array(z.object({ t: z.number(), k: z.enum(["leave", "return", "copy", "paste", "capture", "select", "close", "reopen"]) }))
            .min(1)
            .max(50),
        }),
      },
    },
    async (req, reply) => {
      await addEvents(app, req.params.token, req.body.events);
      return reply.code(204).send();
    },
  );

  const section = z.object({ sectionIndex: z.number().int().min(0) });
  r.post("/api/take/:token/next", { schema: { params, body: section } }, async (req) =>
    goNext(app, req.params.token, req.body.sectionIndex),
  );
  r.post("/api/take/:token/submit", { schema: { params, body: section } }, async (req) =>
    submitAttempt(app, req.params.token, req.body.sectionIndex),
  );
}
