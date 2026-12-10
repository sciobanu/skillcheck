import { describe, expect, it } from "vitest";
import { linkUrl, readLink, signLink } from "../src/candidates/links.js";

const SECRET = "test-secret-test-secret-test-secret-00";
const WS = "11111111-2222-4333-8444-555555555555";
const INV = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("candidate links", () => {
  it("a signed link reads back", () => {
    expect(readLink(SECRET, signLink(SECRET, WS, INV))).toEqual({ workspaceId: WS, invitationId: INV, version: 0 });
  });

  it("a link carries its version: version 0 is the original 86-character link, later ones are new links", () => {
    const v0 = signLink(SECRET, WS, INV);
    const v1 = signLink(SECRET, WS, INV, 1);
    const v2 = signLink(SECRET, WS, INV, 2);
    expect(v0).toBe(signLink(SECRET, WS, INV, 0));
    expect(v1).toMatch(/^[A-Za-z0-9_-]{91}$/);
    expect(new Set([v0, v1, v2]).size).toBe(3);
    expect(readLink(SECRET, v2)).toEqual({ workspaceId: WS, invitationId: INV, version: 2 });
    // The version is signed: changing it breaks the link.
    const raw = Buffer.from(v1, "base64url");
    raw.writeUInt32BE(2, 32);
    expect(readLink(SECRET, raw.toString("base64url"))).toBeNull();
  });

  it("the token is 86 base64url characters", () => {
    const token = signLink(SECRET, WS, INV);
    expect(token).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(linkUrl("https://app.example.test", token)).toBe(`https://app.example.test/a/${token}`);
  });

  it("a changed character, a truncated token or another secret reads as null", () => {
    const token = signLink(SECRET, WS, INV);
    for (let i = 0; i < token.length; i += 7) {
      const flipped = token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
      expect(readLink(SECRET, flipped)).toBeNull();
    }
    // The last character carries only 2 data bits; its 4 spare bits must not be a free variation.
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const last = alphabet.indexOf(token.at(-1)!);
    const siblings = [...alphabet].filter((c, k) => k !== last && k >> 4 === last >> 4);
    expect(siblings).toHaveLength(15);
    for (const c of siblings) expect(readLink(SECRET, token.slice(0, -1) + c)).toBeNull();
    expect(readLink(SECRET, token.slice(0, -1))).toBeNull();
    expect(readLink(SECRET, token + "A")).toBeNull();
    expect(readLink(SECRET, "")).toBeNull();
    expect(readLink(SECRET, "!".repeat(86))).toBeNull();
    expect(readLink("another-secret-another-secret-another", token)).toBeNull();
  });
});
