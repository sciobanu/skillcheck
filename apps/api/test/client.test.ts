import { describe, expect, it } from "vitest";
import { createDb, SERVER_POOL_MAX } from "../src/db/client.js";

describe("createDb", () => {
  it("limits the server's pool to 5 connections", async () => {
    // postgres.js connects lazily, so no database is needed here.
    const db = createDb("postgres://u:p@localhost:5432/x", { max: SERVER_POOL_MAX });
    try {
      expect(SERVER_POOL_MAX).toBe(5);
      expect(db.$client.options.max).toBe(5);
    } finally {
      await db.$client.end();
    }
  });
});
