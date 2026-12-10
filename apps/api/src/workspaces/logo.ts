import { createHash } from "node:crypto";
import { HttpError } from "../http/errors.js";

export const MAX_LOGO_BYTES = 200 * 1024;

export type LogoType = "image/png" | "image/jpeg" | "image/webp";

/** As stored in `workspaces.logo`. */
export type StoredLogo = { type: LogoType; data: string; width: number; height: number; hash: string };

/** The file's first bytes, checked on the server: the declared type alone proves nothing. */
const SIGNATURES: Record<LogoType, (b: Buffer) => boolean> = {
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]*={0,2})$/;

const notAnImage = () => new HttpError(400, "This file isn't a PNG, JPEG or WebP image.");

/** Turns an uploaded data URL into the stored logo, or refuses it (400 wrong kind, 413 too large). */
export function parseLogo(dataUrl: string, width: number, height: number): StoredLogo {
  const m = DATA_URL.exec(dataUrl);
  if (!m) throw notAnImage();
  const type = m[1] as LogoType;
  const bytes = Buffer.from(m[2]!, "base64");
  if (bytes.length > MAX_LOGO_BYTES) throw new HttpError(413, "The logo can be at most 200 KB.");
  if (!SIGNATURES[type](bytes)) throw notAnImage();
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  return { type, data: bytes.toString("base64"), width, height, hash };
}

/** The public path of the logo; the hash changes with the file, so the path can be cached for good. */
export function logoUrl(workspaceId: string, logo: StoredLogo | null): string | null {
  return logo ? `/api/logos/${workspaceId}/${logo.hash}` : null;
}
