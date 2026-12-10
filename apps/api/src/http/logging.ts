import type { FastifyServerOptions } from "fastify";

/** Replaces link tokens in a URL with `:token`: the candidate routes, the email link and `token=` query values. */
export function redactUrl(url: string): string {
  return url
    .replace(/^\/api\/take\/[^/?#]+/, "/api/take/:token")
    .replace(/^\/a\/[^/?#]+/, "/a/:token")
    .replace(/([?&]token=)[^&#]*/g, "$1:token");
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
    stack_trace: err instanceof Error && err.stack ? err.stack : String(err),
  };
}
