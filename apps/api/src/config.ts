import { z } from "zod";

// The value shipped in .env.example; running with it would make session cookies forgeable.
const PLACEHOLDER_SECRET = "change-me-to-32-or-more-random-characters";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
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
});

export interface Config {
  databaseUrl: string;
  sessionSecret: string;
  appUrl: string;
  smtpUrl: string;
  mailFrom: string;
  port: number;
  authRateLimitPerMin: number;
  inviteRateLimitPerHour: number;
}

export function parseConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL,
    sessionSecret: e.SESSION_SECRET,
    appUrl: e.APP_URL,
    smtpUrl: e.SMTP_URL,
    mailFrom: e.MAIL_FROM,
    port: e.PORT,
    authRateLimitPerMin: e.AUTH_RATE_LIMIT_PER_MIN,
    inviteRateLimitPerHour: e.INVITE_RATE_LIMIT_PER_HOUR,
  };
}

export function loadConfig(): Config {
  return parseConfig(process.env);
}
