import type { FastifyServerOptions } from "fastify";

/** Replaces link tokens in a URL with `:token`: the candidate routes, the email link, `token=` and `invite=` values. */
export function redactUrl(url: string): string {
  return url
    .replace(/^\/api\/take\/[^/?#]+/, "/api/take/:token")
    .replace(/^\/a\/[^/?#]+/, "/a/:token")
    .replace(/([?&](?:token|invite)=)[^&#]*/g, "$1:token");
}

/** Cloud Logging's names for pino's levels. */
const SEVERITY: Record<string, string> = {
  trace: "DEBUG",
  debug: "DEBUG",
  info: "INFO",
  warn: "WARNING",
  error: "ERROR",
  fatal: "CRITICAL",
};

/**
 * Pino options for logs in the shape Cloud Logging reads: `severity` and `message`. Requests are logged as method and
 * redacted URL only: no body, headers or cookies.
 */
export function loggerOptions(destination?: NodeJS.WritableStream): Exclude<FastifyServerOptions["logger"], boolean | undefined> {
  return {
    messageKey: "message",
    formatters: { level: (label) => ({ severity: SEVERITY[label] ?? "DEFAULT" }) },
    serializers: { req: (req) => ({ method: req.method, url: redactUrl(req.url) }) },
    ...(destination ? { stream: destination } : {}),
  };
}

/** An unexpected error in the Error Reporting format, so Cloud Error Reporting groups it. */
export function errorReport(err: unknown): {
  "@type": "type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent";
  stack_trace: string;
} {
  return {
    "@type": "type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent",
    stack_trace: stackOf(err),
  };
}

/**
 * A failed query's message lists its bound values (emails, names, answers, hashes), and so does the stack's first line.
 * Keep the query text and the database error code; drop the values.
 */
function stackOf(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const q = err as Error & { query?: unknown; params?: unknown; cause?: { code?: unknown } };
  if (typeof q.query === "string" && "params" in q) {
    const code = typeof q.cause?.code === "string" ? `; database error ${q.cause.code}` : "";
    const frames = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
    return [`${err.name}: Failed query: ${q.query} (parameters omitted${code})`, ...frames].join("\n");
  }
  return err.stack ?? String(err);
}
