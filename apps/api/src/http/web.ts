import { resolve, sep } from "node:path";
import helmet from "@fastify/helmet";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

/**
 * Serves the built web app from `webDist` on the same origin as the API and sets
 * security headers on every response. Unknown non-API GETs fall back to index.html
 * through the not-found handler in errors.ts.
 */
export function registerWeb(app: FastifyInstance, webDist: string): void {
  app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Inline styles: the palette is written into <style id="brandcss"> at runtime.
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    strictTransportSecurity: { maxAge: 31536000 },
    referrerPolicy: { policy: "no-referrer" },
  });

  const assetsDir = resolve(webDist, "assets") + sep;
  app.register(fastifyStatic, {
    root: webDist,
    setHeaders: (reply, filePath) => {
      if (filePath.startsWith(assetsDir)) {
        reply.header("Cache-Control", "public, max-age=31536000, immutable");
      } else if (filePath.endsWith("/index.html")) {
        reply.header("Cache-Control", "no-cache");
      }
    },
  });
}
