import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb, SERVER_POOL_MAX } from "./db/client.js";
import { SmtpMailer } from "./email/mailer.js";
import { errorReport } from "./http/logging.js";

// Cloud Run sends SIGTERM and allows 10 seconds before killing the instance.
const SHUTDOWN_TIMEOUT_MS = 8000;

const config = loadConfig();
const db = createDb(config.databaseUrl, { max: SERVER_POOL_MAX });
const app = buildApp({
  db,
  mailer: new SmtpMailer(config.smtpUrl, config.mailFrom),
  config,
  logger: true,
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) {
    app.log.warn(`${signal} received again, exiting immediately`);
    process.exit(1);
  }
  shuttingDown = true;
  app.log.info(`${signal} received, shutting down`);
  const timer = setTimeout(() => {
    app.log.error("shutdown timed out");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  timer.unref();
  app
    .close()
    .then(() => db.$client.end())
    .then(
      () => process.exit(0),
      (err) => {
        app.log.error(errorReport(err), "shutdown failed");
        process.exit(1);
      },
    );
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

await app.listen({ port: config.port, host: "0.0.0.0" });
