import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { SmtpMailer } from "./email/mailer.js";

const config = loadConfig();
const app = buildApp({
  db: createDb(config.databaseUrl),
  mailer: new SmtpMailer(config.smtpUrl, config.mailFrom),
  config,
  logger: true,
});

await app.listen({ port: config.port, host: "0.0.0.0" });
