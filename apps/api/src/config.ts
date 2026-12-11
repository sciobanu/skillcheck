import { z } from "zod";
import { senderAddress } from "./email/graph-mailer.js";

// The value shipped in .env.example; running with it would make session cookies forgeable.
const PLACEHOLDER_SECRET = "change-me-to-32-or-more-random-characters";
const PLACEHOLDER_KEY_SECRET = "change-me-to-another-32-or-more-random-characters";

const optionalText = z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).optional());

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
  // Signs candidate and invitation links and encrypts authenticator secrets: kept apart from the cookie secret.
  KEY_SECRET: z
    .string()
    .min(32, "must be at least 32 characters")
    .refine((v) => v !== PLACEHOLDER_KEY_SECRET, "must be changed from the .env.example placeholder"),
  APP_URL: z.string().min(1),
  // Not needed when email goes through Microsoft Graph (MS_*).
  SMTP_URL: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(10),
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(600),
  LOOKUP_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(30),
  INVITE_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(20),
  // Number of trusted proxy hops in front of the app; 0 trusts none.
  TRUST_PROXY: z.coerce.number().int().nonnegative().default(0),
  WEB_DIST: z.string().min(1).optional(),
  // Comma-separated emails of the Vettora operators (platform admins); empty means none.
  PLATFORM_ADMIN_EMAILS: z.string().default(""),
  // All three send through Microsoft Graph (Exchange Online) instead of SMTP; empty counts as unset.
  MS_TENANT_ID: optionalText,
  MS_CLIENT_ID: optionalText,
  MS_CLIENT_SECRET: optionalText,
});

const GRAPH_KEYS = ["MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET"] as const;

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
  /** Signs the session cookie. */
  sessionSecret: string;
  /** Signs links (candidate, member and company invitations) and encrypts authenticator secrets. */
  keySecret: string;
  appUrl: string;
  /** Exactly one of smtpUrl and graph is set. */
  smtpUrl?: string;
  graph?: { tenantId: string; clientId: string; clientSecret: string };
  mailFrom: string;
  port: number;
  authRateLimitPerMin: number;
  /** Every /api route, per address. Candidates behind one office address share it, so it is generous. */
  apiRateLimitPerMin: number;
  /** Public lookups by a code or token in the URL, per address. */
  lookupRateLimitPerMin: number;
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
  const graphSet = GRAPH_KEYS.filter((k) => e[k] !== undefined);
  if (graphSet.length > 0 && graphSet.length < GRAPH_KEYS.length) {
    const missing = GRAPH_KEYS.filter((k) => e[k] === undefined);
    throw new Error(
      `Invalid configuration: set all of MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET to send through Microsoft Graph, or none of them (missing: ${missing.join(", ")})`,
    );
  }
  const graph =
    graphSet.length > 0 ? { tenantId: e.MS_TENANT_ID!, clientId: e.MS_CLIENT_ID!, clientSecret: e.MS_CLIENT_SECRET! } : undefined;
  if (graph !== undefined) {
    try {
      senderAddress(e.MAIL_FROM);
    } catch {
      throw new Error(
        'Invalid configuration: MAIL_FROM: must be an email address, or "Name <address>", to send through Microsoft Graph',
      );
    }
  }
  if (e.KEY_SECRET === e.SESSION_SECRET) {
    throw new Error("Invalid configuration: KEY_SECRET: must differ from SESSION_SECRET");
  }
  if (graph === undefined && e.SMTP_URL === undefined) {
    throw new Error("Invalid configuration: SMTP_URL: required unless MS_TENANT_ID, MS_CLIENT_ID and MS_CLIENT_SECRET are set");
  }
  return {
    databaseUrl,
    sessionSecret: e.SESSION_SECRET,
    keySecret: e.KEY_SECRET,
    appUrl: e.APP_URL,
    ...(graph === undefined ? { smtpUrl: e.SMTP_URL } : { graph }),
    mailFrom: e.MAIL_FROM,
    port: e.PORT,
    authRateLimitPerMin: e.AUTH_RATE_LIMIT_PER_MIN,
    apiRateLimitPerMin: e.API_RATE_LIMIT_PER_MIN,
    lookupRateLimitPerMin: e.LOOKUP_RATE_LIMIT_PER_MIN,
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
