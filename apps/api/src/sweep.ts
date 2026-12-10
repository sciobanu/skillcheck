// The hourly sweep (a Cloud Run job started by Cloud Scheduler): node dist/sweep.js
import type { JobLog } from "./attempts/notify.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { SmtpMailer } from "./email/mailer.js";
import { runSweep } from "./jobs/sweep.js";

/** One JSON line per entry, in the shape Cloud Logging reads (severity, message). */
const line = (severity: "INFO" | "ERROR") => (fields: object, message: string) =>
  console.log(JSON.stringify({ severity, message, ...fields }));
const log: JobLog = { info: line("INFO"), error: line("ERROR") };

const config = loadConfig();
const db = createDb(config.databaseUrl, { max: 2 });
try {
  const report = await runSweep({
    db,
    mailer: new SmtpMailer(config.smtpUrl, config.mailFrom),
    appUrl: config.appUrl,
    now: Date.now,
    log,
  });
  log.info(report, "sweep finished");
  if (report.failed > 0) process.exitCode = 1;
} catch (err) {
  // Only the code: never a connection URL or password.
  log.error({ code: (err as { code?: unknown }).code }, "sweep failed");
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
