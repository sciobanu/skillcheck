import { describe, expect, it } from "vitest";
import { safeNext } from "../src/pages/AuthCard";

describe("safeNext", () => {
  it.each([
    "//evil.com",
    "/\\evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "/\r/evil.com",
    "/%09/evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "evil.com",
    "",
  ])("falls back to /app for %j", (next) => {
    expect(safeNext(next)).toBe("/app");
  });

  it("falls back to /app when missing", () => {
    expect(safeNext(null)).toBe("/app");
  });

  it("keeps a legitimate same-origin path", () => {
    expect(safeNext("/join?token=x")).toBe("/join?token=x");
    expect(safeNext("/app/members#top")).toBe("/app/members#top");
  });
});
