import { readFileSync } from "node:fs";
import type { AssessmentFile } from "@skillcheck/engine";
import { eq } from "drizzle-orm";
import { signLink } from "../../src/candidates/links.js";
import { attempts, candidates, invitations, projects, usage, users, workspaces } from "../../src/db/schema.js";
import type { testApp } from "./app.js";

type T = Awaited<ReturnType<typeof testApp>>;

export const supportFile = JSON.parse(
  readFileSync(new URL("../../../../packages/engine/test/fixtures/valid/support.json", import.meta.url), "utf8"),
) as AssessmentFile;
export const PASSWORD = "correct horse battery";
export const SECRET = "test-secret-test-secret-test-secret-00";

/**
 * Helpers for tests of the public candidate-link routes: workspaces, invitations, begin and take calls.
 * Takes a getter because the app is built in `beforeAll`.
 */
export function takeKit(getT: () => T) {
  let n = 0;
  /** A candidate invited to a project; returns the signed link token. */
  async function invite(workspaceId: string, projectId: string, extraTime = 0) {
    const t = getT();
    const [c] = await t.adminDb
      .insert(candidates)
      .values({ workspaceId, name: "Bea Lane", email: `bea${++n}@example.test`, extraTime })
      .returning();
    const [i] = await t.adminDb
      .insert(invitations)
      .values({ workspaceId, projectId, candidateId: c!.id, expiresAt: new Date(t.clock.now + 14 * 86400000) })
      .returning();
    return { invitationId: i!.id, token: signLink(SECRET, workspaceId, i!.id) };
  }
  async function setup(extraTime = 0, cap?: number, assessment: AssessmentFile = supportFile) {
    const t = getT();
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName: "Acme Hiring", name: "Ana", email: `begin${++n}@example.com`, password: PASSWORD, acceptDpa: true },
    });
    const { workspaceId, userId } = res.json() as { workspaceId: string; userId: string };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, userId));
    if (cap !== undefined) {
      await t.adminDb.update(workspaces).set({ monthlyCap: cap }).where(eq(workspaces.id, workspaceId));
    }
    const [project] = await t.adminDb
      .insert(projects)
      .values({ workspaceId, name: "Support", welcome: "Welcome aboard.", assessment, fileName: "q.json", status: "active" })
      .returning();
    return { workspaceId, projectId: project!.id, ...(await invite(workspaceId, project!.id, extraTime)) };
  }
  const take = (token: string) => getT().app.inject({ method: "GET", url: `/api/take/${token}` });
  const begin = (token: string, body: object = { fields: ["Bea Lane", "9 Dec"], consent: true }) =>
    getT().app.inject({ method: "POST", url: `/api/take/${token}/begin`, payload: body });
  const startedOf = async (workspaceId: string) =>
    (await getT().adminDb.select().from(usage).where(eq(usage.workspaceId, workspaceId)))[0]?.started ?? 0;
  const attemptsOf = (workspaceId: string) =>
    getT().adminDb.select().from(attempts).where(eq(attempts.workspaceId, workspaceId));
  return { invite, setup, take, begin, startedOf, attemptsOf };
}
