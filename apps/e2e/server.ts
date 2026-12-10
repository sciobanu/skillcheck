/**
 * The app for the end-to-end test: a throwaway Postgres container, emails kept in memory and the built web app,
 * on http://127.0.0.1:4310. `GET /__e2e/mail?to=<email>` returns the latest email to that address;
 * `POST /__e2e/mail-fail?on=1|0` makes every send fail (or work again); `POST /__e2e/expire-invitation?email=` ends
 * that address's member invitation two days ago. The routes exist only here.
 */
import { fileURLToPath } from "node:url";
import { buildApp } from "../api/src/app.js";
import { MailError, MemoryMailer } from "../api/src/email/mailer.js";
import { testConfig } from "../api/test/helpers/app.js";
import { startTestDb } from "../api/test/helpers/db.js";

const PORT = 4310;

const testDb = await startTestDb();
const mailer = new MemoryMailer();
let mailFails = false;
const send = mailer.send.bind(mailer);
mailer.send = async (m) => {
  if (mailFails) throw new MailError(undefined);
  return send(m);
};
const app = buildApp({
  db: testDb.appDb,
  mailer,
  config: {
    ...testConfig,
    port: PORT,
    appUrl: `http://127.0.0.1:${PORT}`,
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

app.post<{ Querystring: { on?: string } }>("/__e2e/mail-fail", async (req) => {
  mailFails = req.query.on === "1";
  return { ok: true };
});

app.post<{ Querystring: { email?: string } }>("/__e2e/expire-invitation", async (req) => {
  await testDb.adminDb.$client`update member_invitations set expires_at = now() - interval '2 days' where email = ${req.query.email ?? ""}`;
  return { ok: true };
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

await app.listen({ port: PORT, host: "127.0.0.1" });
