import { z } from "zod";

// The value shipped in .env.example; running with it would make session cookies forgeable.
const PLACEHOLDER_SECRET = "change-me-to-32-or-more-random-characters";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  DB_HOST: z.string().min(1).optional(),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().min(1).optional(),
  DB_USER: z.string().min(1).optional(),
  DB_PASSWORD: z.string().min(1).optional(),
  SESSION_SECRET: z
    .string()
    .min(32, "must be at least 32 characters")
    .refine((v) => v !== PLACEHOLDER_SECRET, "must be changed from the .env.example placeholder"),
  APP_URL: z.string().min(1),
  SMTP_URL: z.string().min(1),
  MAIL_FROM: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(10),
  INVITE_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(20),
  // Number of trusted proxy hops in front of the app; 0 trusts none.
  TRUST_PROXY: z.coerce.number().int().nonnegative().default(0),
  WEB_DIST: z.string().min(1).optional(),
  // Comma-separated emails of the Vettora operators (platform admins); empty means none.
  PLATFORM_ADMIN_EMAILS: z.string().default(""),
});

export interface DatabaseUrlParts {
  host: string;
  port: number;
  name: string;
  user: string;
  password: string;
}

/** A host starting with "/" is a Unix socket folder (Cloud SQL on Cloud Run). */
export function buildDatabaseUrl(parts: DatabaseUrlParts): string {
  const user = encodeURIComponent(parts.user);
  const password = encodeURIComponent(parts.password);
  const name = encodeURIComponent(parts.name);
  if (parts.host.startsWith("/")) {
    return `postgres://${user}:${password}@/${name}?host=${encodeURIComponent(parts.host)}`;
  }
  return `postgres://${user}:${password}@${parts.host}:${parts.port}/${name}`;
}

export interface Config {
  databaseUrl: string;
  sessionSecret: string;
  appUrl: string;
  smtpUrl: string;
  mailFrom: string;
  port: number;
  authRateLimitPerMin: number;
  inviteRateLimitPerHour: number;
  trustProxy: number;
  webDist?: string;
  /** Lower-cased. */
  platformAdminEmails: string[];
}

export function parseConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const e = parsed.data;
  let databaseUrl = e.DATABASE_URL;
  if (databaseUrl === undefined) {
    const missing = (["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"] as const).filter((k) => e[k] === undefined);
    if (missing.length > 0) {
      throw new Error(
        `Invalid configuration: set DATABASE_URL, or all of DB_HOST, DB_NAME, DB_USER, DB_PASSWORD (missing: ${missing.join(", ")})`,
      );
    }
    databaseUrl = buildDatabaseUrl({
      host: e.DB_HOST!,
      port: e.DB_PORT,
      name: e.DB_NAME!,
      user: e.DB_USER!,
      password: e.DB_PASSWORD!,
    });
  }
  return {
    databaseUrl,
    sessionSecret: e.SESSION_SECRET,
    appUrl: e.APP_URL,
    smtpUrl: e.SMTP_URL,
    mailFrom: e.MAIL_FROM,
    port: e.PORT,
    authRateLimitPerMin: e.AUTH_RATE_LIMIT_PER_MIN,
    inviteRateLimitPerHour: e.INVITE_RATE_LIMIT_PER_HOUR,
    trustProxy: e.TRUST_PROXY,
    webDist: e.WEB_DIST,
    platformAdminEmails: e.PLATFORM_ADMIN_EMAILS.split(",")
      .map((v) => v.trim().toLowerCase())
      .filter((v) => v !== ""),
  };
}

export function loadConfig(): Config {
  return parseConfig(process.env);
}
