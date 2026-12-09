import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApp } from "./helpers/app.js";

const inject = (t: Awaited<ReturnType<typeof testApp>>) =>
  t.app.inject({
    method: "GET",
    url: "/api/whoami-ip",
    remoteAddress: "169.254.1.1",
    headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.7" },
  });

describe("trusted proxy hops", () => {
  describe("with 1 hop", () => {
    let t: Awaited<ReturnType<typeof testApp>>;
    beforeAll(async () => {
      t = await testApp({ trustProxy: 1 });
      t.app.get("/api/whoami-ip", async (req) => req.ip);
    });
    afterAll(() => t.close());

    it("req.ip is the address the proxy added, not one the client supplied", async () => {
      expect((await inject(t)).body).toBe("203.0.113.7");
    });
  });

  describe("with 0 hops", () => {
    let t: Awaited<ReturnType<typeof testApp>>;
    beforeAll(async () => {
      t = await testApp({ trustProxy: 0 });
      t.app.get("/api/whoami-ip", async (req) => req.ip);
    });
    afterAll(() => t.close());

    it("X-Forwarded-For is ignored", async () => {
      expect((await inject(t)).body).toBe("169.254.1.1");
    });
  });
});
