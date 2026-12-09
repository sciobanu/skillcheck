import { createHmac, timingSafeEqual } from "node:crypto";

const PURPOSE = "candidate-link-v1";
const ID_BYTES = 16;
const MAC_BYTES = 32;
const TOKEN_LENGTH = Math.ceil(((2 * ID_BYTES + MAC_BYTES) * 4) / 3);

let derived: { secret: string; key: Buffer } | undefined;

/** The link key is derived from the session secret, so rotating the secret breaks every open link. */
function linkKey(secret: string): Buffer {
  if (derived?.secret !== secret) derived = { secret, key: createHmac("sha256", secret).update(PURPOSE).digest() };
  return derived.key;
}

const idBytes = (id: string) => Buffer.from(id.replaceAll("-", ""), "hex");
const idString = (b: Buffer) => {
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const mac = (secret: string, payload: Buffer) => createHmac("sha256", linkKey(secret)).update(payload).digest();

/** A personal link token: workspace id and invitation id, then a MAC over both. */
export function signLink(secret: string, workspaceId: string, invitationId: string): string {
  const payload = Buffer.concat([idBytes(workspaceId), idBytes(invitationId)]);
  return Buffer.concat([payload, mac(secret, payload)]).toString("base64url");
}

export function readLink(secret: string, token: string): { workspaceId: string; invitationId: string } | null {
  if (token.length !== TOKEN_LENGTH || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const raw = Buffer.from(token, "base64url");
  // Only the canonical spelling is a valid link: spare bits in the last character must not vary the token.
  if (raw.length !== 2 * ID_BYTES + MAC_BYTES || raw.toString("base64url") !== token) return null;
  const payload = raw.subarray(0, 2 * ID_BYTES);
  if (!timingSafeEqual(raw.subarray(2 * ID_BYTES), mac(secret, payload))) return null;
  return { workspaceId: idString(payload.subarray(0, ID_BYTES)), invitationId: idString(payload.subarray(ID_BYTES)) };
}

export const linkUrl = (appUrl: string, token: string) => `${appUrl}/a/${token}`;
