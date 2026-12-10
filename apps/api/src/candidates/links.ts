import { createHmac, timingSafeEqual } from "node:crypto";

const ID_BYTES = 16;
const MAC_BYTES = 32;
const TOKEN_LENGTH = Math.ceil(((2 * ID_BYTES + MAC_BYTES) * 4) / 3);

const idBytes = (id: string) => Buffer.from(id.replaceAll("-", ""), "hex");
const idString = (b: Buffer) => {
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

export type LinkCodec = {
  sign(secret: string, workspaceId: string, invitationId: string): string;
  read(secret: string, token: string): { workspaceId: string; invitationId: string } | null;
};

/**
 * Signed link tokens: workspace id and invitation id, then a MAC over both. The MAC key is derived from the session
 * secret and `purpose`, so rotating the secret breaks every open link and a token made for one purpose never reads
 * under another.
 */
export function linkCodec(purpose: string): LinkCodec {
  let derived: { secret: string; key: Buffer } | undefined;
  const linkKey = (secret: string) => {
    if (derived?.secret !== secret) derived = { secret, key: createHmac("sha256", secret).update(purpose).digest() };
    return derived.key;
  };
  const mac = (secret: string, payload: Buffer) => createHmac("sha256", linkKey(secret)).update(payload).digest();
  return {
    sign(secret, workspaceId, invitationId) {
      const payload = Buffer.concat([idBytes(workspaceId), idBytes(invitationId)]);
      return Buffer.concat([payload, mac(secret, payload)]).toString("base64url");
    },
    read(secret, token) {
      if (token.length !== TOKEN_LENGTH || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
      const raw = Buffer.from(token, "base64url");
      // Only the canonical spelling is a valid link: spare bits in the last character must not vary the token.
      if (raw.length !== 2 * ID_BYTES + MAC_BYTES || raw.toString("base64url") !== token) return null;
      const payload = raw.subarray(0, 2 * ID_BYTES);
      if (!timingSafeEqual(raw.subarray(2 * ID_BYTES), mac(secret, payload))) return null;
      return { workspaceId: idString(payload.subarray(0, ID_BYTES)), invitationId: idString(payload.subarray(ID_BYTES)) };
    },
  };
}

const candidate = linkCodec("candidate-link-v1");

/** A candidate's personal link token. */
export const signLink = candidate.sign;
export const readLink = candidate.read;

export const linkUrl = (appUrl: string, token: string) => `${appUrl}/a/${token}`;
