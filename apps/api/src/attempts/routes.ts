import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { beginAttempt, takeView } from "./service.js";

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
}
