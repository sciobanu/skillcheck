import type { Config } from "../config.js";
import { GraphMailer } from "./graph-mailer.js";
import { type Mailer, SmtpMailer } from "./mailer.js";

/** Microsoft Graph when its credentials are configured, otherwise SMTP. */
export function createMailer(config: Pick<Config, "smtpUrl" | "graph" | "mailFrom">): Mailer {
  if (config.graph !== undefined) return new GraphMailer(config.graph, config.mailFrom);
  return new SmtpMailer(config.smtpUrl!, config.mailFrom);
}
