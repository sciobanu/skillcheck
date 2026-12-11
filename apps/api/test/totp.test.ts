import { describe, expect, it } from "vitest";
import { base32, decryptSecret, encryptSecret, newSecret, otpauthUri, totpAt, verifyTotp } from "../src/auth/totp.js";

// RFC 6238, appendix B: the SHA-1 secret is the ASCII string "12345678901234567890"; codes are the last 6 of 8 digits.
const RFC_SECRET = base32(Buffer.from("12345678901234567890"));

describe("totp", () => {
  it("matches the RFC 6238 test values", () => {
    expect(totpAt(RFC_SECRET, 59_000)).toBe("287082");
    expect(totpAt(RFC_SECRET, 1_111_111_109_000)).toBe("081804");
    expect(totpAt(RFC_SECRET, 1_234_567_890_000)).toBe("005924");
    expect(totpAt(RFC_SECRET, 20_000_000_000_000)).toBe("353130");
  });

  it("accepts the current code and the one either side, each step once", () => {
    const now = 1_234_567_890_000;
    const step = Math.floor(now / 30_000);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now), now, null)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now - 30_000), now, null)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now + 30_000), now, null)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now - 60_000), now, null)).toBeNull();
    // A code already used (its step is not after the last accepted one) is refused.
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now), now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "12 34 56", now, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", now, null)).toBeNull();
  });

  it("tolerates spaces in a typed code", () => {
    const now = 59_000;
    expect(verifyTotp(RFC_SECRET, "287 082", now, null)).toBe(1);
  });

  it("stores the secret encrypted, and only the same key opens it", () => {
    const secret = newSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const keys = { keySecret: "key-one-key-one-key-one-key-one-00", sessionSecret: "session-session-session-session-00" };
    const stored = encryptSecret(secret, keys);
    expect(stored).toMatch(/^v2\./);
    expect(stored).not.toContain(secret);
    expect(decryptSecret(stored, keys)).toBe(secret);
    expect(() => decryptSecret(stored, { ...keys, keySecret: "another-key-another-key-another-00" })).toThrow();
    // A secret stored before the key secret existed ("v1") opens with the session secret.
    const v1 = encryptSecret(secret, { keySecret: keys.sessionSecret }).replace(/^v2\./, "v1.");
    expect(decryptSecret(v1, keys)).toBe(secret);
  });

  it("builds the link authenticator apps understand", () => {
    expect(otpauthUri("JBSWY3DPEHPK3PXP", "ada@example.test")).toBe(
      "otpauth://totp/Vettora:ada%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=Vettora&algorithm=SHA1&digits=6&period=30",
    );
  });
});
