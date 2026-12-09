import type {} from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((req, reply) => {
    // With the web app registered (see web.ts), page URLs get index.html and the
    // client router takes over; API paths keep the JSON 404.
    if (req.method === "GET" && !req.url.startsWith("/api/") && app.hasReplyDecorator("sendFile")) {
      return reply.code(200).sendFile("index.html");
    }
    reply.code(404).send({ error: "Not found" });
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      const where = first?.instancePath ? `${first.instancePath.replace(/^\//, "")}: ` : "";
      return reply.code(400).send({ error: `${where}${first?.message ?? "Invalid request"}` });
    }
    // Client errors raised by Fastify or its plugins (bad JSON, rate limit, ...).
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      const message = (err as { message?: string }).message ?? "Bad request";
      return reply.code(status).send({ error: message });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "Internal error" });
  });
}
