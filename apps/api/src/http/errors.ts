import type {} from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { errorReport, redactUrl } from "./logging.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((req, reply) => {
    // With the web app registered (see web.ts), page URLs get index.html and the
    // client router takes over; API paths and missing assets keep the 404.
    const path = req.url.split("?", 1)[0] ?? "";
    const isApi = path === "/api" || path.startsWith("/api/");
    const isAsset = path.startsWith("/assets/");
    if (
      (req.method === "GET" || req.method === "HEAD") &&
      !isApi &&
      !isAsset &&
      app.hasReplyDecorator("sendFile")
    ) {
      return reply.code(200).sendFile("index.html");
    }
    reply.code(404).send({ error: "Not found" });
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message, ...err.details });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      const where = first?.instancePath ? `${first.instancePath.replace(/^\//, "")}: ` : "";
      return reply.code(400).send({ error: `${where}${first?.message ?? "Invalid request"}` });
    }
    if ((err as { code?: string }).code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      const limit = req.routeOptions.bodyLimit ?? app.initialConfig.bodyLimit ?? 1_048_576;
      const size = limit >= 1_048_576 ? `${Math.round(limit / 1_048_576)} MB` : `${Math.round(limit / 1024)} KB`;
      return reply.code(413).send({ error: `This file is too large. The limit is ${size}.` });
    }
    // Client errors raised by Fastify or its plugins (bad JSON, rate limit, ...).
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      const message = (err as { message?: string }).message ?? "Bad request";
      return reply.code(status).send({ error: message });
    }
    req.log.error({ ...errorReport(err), url: redactUrl(req.url) }, "unhandled error");
    return reply.code(500).send({ error: "Internal error" });
  });
}
