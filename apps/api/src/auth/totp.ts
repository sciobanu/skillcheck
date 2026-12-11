import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

/** Authenticator-app codes (RFC 6238): HMAC-SHA1, 30-second steps, 6 digits. */
const STEP_MS = 30_000;
const DIGITS = 6;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function fromBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of text.replace(/=+$/, "")) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret: 20 bytes, as the 32 base32 characters people type into their app. */
export const newSecret = (): string => base32(randomBytes(20));

function codeForStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const n = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(n % 10 ** DIGITS).padStart(DIGITS, "0");
}

export const totpAt = (secret: string, now: number): string => codeForStep(secret, Math.floor(now / STEP_MS));

/**
 * Checks a typed code against the current step and the one either side (clock drift). Returns the step it matched,
 * or null. A step at or before `lastStep` is refused, so each code works once.
 */
export function verifyTotp(secret: string, typed: string, now: number, lastStep: number | null): number | null {
  const code = typed.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / STEP_MS);
  for (const step of [current - 1, current, current + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (codeForStep(secret, step) === code) return step;
  }
  return null;
}

export const otpauthUri = (secret: string, email: string): string =>
  `otpauth://totp/Vettora:${encodeURIComponent(email)}?secret=${secret}&issuer=Vettora&algorithm=SHA1&digits=6&period=30`;

/**
 * The secret is stored encrypted (AES-256-GCM), so a database copy alone can't make codes. "v2": the key is derived from
 * the key secret; "v1" (before it existed): from the session secret.
 */
const keyFrom = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "vettora", "totp-secret", 32));

export function encryptSecret(secret: string, keys: { keySecret: string }): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(keys.keySecret), iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v2", iv.toString("base64url"), data.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}

export function decryptSecret(stored: string, keys: { keySecret: string; sessionSecret: string }): string {
  const [version, iv, data, tag] = stored.split(".");
  if ((version !== "v1" && version !== "v2") || !iv || !data || !tag) throw new Error("unknown secret format");
  const key = keyFrom(version === "v2" ? keys.keySecret : keys.sessionSecret);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
