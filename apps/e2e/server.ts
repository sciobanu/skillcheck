/**
 * The app for the end-to-end test: a throwaway Postgres container, emails kept in memory and the built web app,
 * on http://localhost:4310. `GET /__e2e/mail?to=<email>` returns the latest email to that address; the route
 * exists only here.
 */
import { fileURLToPath } from "node:url";
import { buildApp } from "../api/src/app.js";
import { MemoryMailer } from "../api/src/email/mailer.js";
import { testConfig } from "../api/test/helpers/app.js";
import { startTestDb } from "../api/test/helpers/db.js";

const PORT = 4310;

const testDb = await startTestDb();
const mailer = new MemoryMailer();
const app = buildApp({
  db: testDb.appDb,
  mailer,
  config: {
    ...testConfig,
    port: PORT,
    appUrl: `http://localhost:${PORT}`,
    webDist: fileURLToPath(new URL("../web/dist", import.meta.url)),
  },
  // A test clock that follows the real one.
  now: () => Date.now(),
});

app.get<{ Querystring: { to?: string } }>("/__e2e/mail", async (req, reply) => {
  const mail = mailer.sent.filter((m) => m.to === req.query.to).at(-1);
  if (!mail) return reply.code(404).send({ message: "No email to this address" });
  return { subject: mail.subject, text: mail.text };
});

let stopping = false;
process.on("SIGTERM", () => {
  if (stopping) return;
  stopping = true;
  void app
    .close()
    .then(() => testDb.stop())
    .then(
      () => process.exit(0),
      (err) => {
        console.error(err);
        process.exit(1);
      },
    );
});

await app.listen({ port: PORT, host: "localhost" });
