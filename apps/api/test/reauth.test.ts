import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

const PASSWORD = "correct horse battery";
let t: Awaited<ReturnType<typeof testApp>>;

beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t.close());

const call = (method: "POST" | "DELETE", url: string, cookie: string, payload: object) =>
  t.app.inject({ method, url, payload, headers: { cookie } });
async function signup(email: string, companyName: string) {
  const res = await t.app.inject({
    method: "POST",
    url: "/api/auth/signup",
    payload: { companyName, name: "Ana", email, password: PASSWORD, acceptDpa: true },
  });
  const c = res.cookies.find((x) => x.name === "sc_session")!;
  return { cookie: `sc_session=${c.value}`, ...(res.json() as { userId: string; workspaceId: string }) };
}

it("deleting the company needs the owner's password, and wrong ones count toward the sign-in wait", async () => {
  const o = await signup("delete-owner@example.test", "Doomed Ltd");
  const missing = await call("DELETE", "/api/workspaces/current", o.cookie, { confirmName: "Doomed Ltd" });
  expect(missing.statusCode).toBe(400);
  const wrong = await call("DELETE", "/api/workspaces/current", o.cookie, { confirmName: "Doomed Ltd", password: "not my password" });
  expect(wrong.statusCode).toBe(403);
  expect(wrong.json()).toEqual({ error: "Wrong password." });
  const [u] = await t.adminDb.select().from(users).where(eq(users.id, o.userId));
  expect(u!.failedSignins).toBe(1);
  const [w] = await t.adminDb.select().from(workspaces).where(eq(workspaces.id, o.workspaceId));
  expect(w!.status).toBe("active");

  expect((await call("DELETE", "/api/workspaces/current", o.cookie, { confirmName: "Doomed Ltd", password: PASSWORD })).statusCode).toBe(204);
});

it("handing over ownership needs the owner's password", async () => {
  const o = await signup("handover-owner@example.test", "Handover Ltd");
  const wrong = await call("POST", "/api/workspaces/owner", o.cookie, { userId: o.userId, password: "not my password" });
  expect(wrong.statusCode).toBe(403);
  expect(wrong.json()).toEqual({ error: "Wrong password." });
  expect((await call("POST", "/api/workspaces/owner", o.cookie, { userId: o.userId })).statusCode).toBe(400);
});
