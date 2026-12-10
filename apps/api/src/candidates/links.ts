import { createHmac, timingSafeEqual } from "node:crypto";

const ID_BYTES = 16;
const VERSION_BYTES = 4;
const MAC_BYTES = 32;
const encodedLength = (bytes: number) => Math.ceil((bytes * 4) / 3);
/** Version 0 links have no version bytes, so every link sent before versions existed still reads. */
const LENGTH_V0 = encodedLength(2 * ID_BYTES + MAC_BYTES);
const LENGTH_VERSIONED = encodedLength(2 * ID_BYTES + VERSION_BYTES + MAC_BYTES);

const idBytes = (id: string) => Buffer.from(id.replaceAll("-", ""), "hex");
const idString = (b: Buffer) => {
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

export type LinkCodec = {
  sign(secret: string, workspaceId: string, invitationId: string, version?: number): string;
  read(secret: string, token: string): { workspaceId: string; invitationId: string; version: number } | null;
};

/**
 * Signed link tokens: workspace id, invitation id and (from version 1) a 4-byte link version, then a MAC over them.
 * A new version makes a new link; the reader checks it against the row's, so the old link stops working. The MAC key is derived from the session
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
    sign(secret, workspaceId, invitationId, version = 0) {
      const parts = [idBytes(workspaceId), idBytes(invitationId)];
      if (version > 0) {
        const v = Buffer.alloc(VERSION_BYTES);
        v.writeUInt32BE(version);
        parts.push(v);
      }
      const payload = Buffer.concat(parts);
      return Buffer.concat([payload, mac(secret, payload)]).toString("base64url");
    },
    read(secret, token) {
      if ((token.length !== LENGTH_V0 && token.length !== LENGTH_VERSIONED) || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
      const raw = Buffer.from(token, "base64url");
      const payloadBytes = token.length === LENGTH_V0 ? 2 * ID_BYTES : 2 * ID_BYTES + VERSION_BYTES;
      // Only the canonical spelling is a valid link: spare bits in the last character must not vary the token.
      if (raw.length !== payloadBytes + MAC_BYTES || raw.toString("base64url") !== token) return null;
      const payload = raw.subarray(0, payloadBytes);
      if (!timingSafeEqual(raw.subarray(payloadBytes), mac(secret, payload))) return null;
      const version = payloadBytes > 2 * ID_BYTES ? payload.readUInt32BE(2 * ID_BYTES) : 0;
      // A version-0 payload is only ever spelled without version bytes.
      if (payloadBytes > 2 * ID_BYTES && version === 0) return null;
      return {
        workspaceId: idString(payload.subarray(0, ID_BYTES)),
        invitationId: idString(payload.subarray(ID_BYTES, 2 * ID_BYTES)),
        version,
      };
    },
  };
}

const candidate = linkCodec("candidate-link-v1");

/** A candidate's personal link token. */
export const signLink = candidate.sign;
export const readLink = candidate.read;

export const linkUrl = (appUrl: string, token: string) => `${appUrl}/a/${token}`;
