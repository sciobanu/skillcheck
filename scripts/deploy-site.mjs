#!/usr/bin/env node
// Uploads a built static site to Firebase Hosting with the REST API (v1beta1):
// create a version, list its files by the SHA-256 of their gzipped content,
// upload the ones Firebase does not have yet, finalize, release.
// The access token is read from stdin so it never shows in the process list
// or the output; API calls are billed to --project (x-goog-user-project).
//
// Usage: gcloud auth print-access-token |
//          node scripts/deploy-site.mjs --site <site id> --project <project> --dir apps/web/dist-site
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

export const API = "https://firebasehosting.googleapis.com/v1beta1";

/** Hosting configuration of every version: /privacy serves privacy.html; the hashed build assets never change. */
export const CONFIG = {
  cleanUrls: true,
  headers: [{ glob: "/assets/**", headers: { "Cache-Control": "public, max-age=31536000, immutable" } }],
};

/** Every file under `dir`, keyed by its site path ("/index.html"), with its gzipped bytes and their SHA-256. */
export async function prepareFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = new Map();
  for (const e of entries) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name);
    const path = "/" + relative(dir, full).split(sep).join("/");
    const gzipped = gzipSync(await readFile(full), { level: 9 });
    files.set(path, { gzipped, hash: createHash("sha256").update(gzipped).digest("hex") });
  }
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
}

/** Deploys `dir` to the Hosting site `site` and returns the released version's name. */
export async function deploySite({ site, project, dir, token, api = API, log = console.log }) {
  const call = async (method, url, body) => {
    const binary = body instanceof Uint8Array;
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "x-goog-user-project": project,
        "content-type": binary ? "application/octet-stream" : "application/json",
      },
      body: body === undefined ? undefined : binary ? body : JSON.stringify(body),
    });
    const answer = await res.text();
    if (!res.ok) throw new Error(`${method} ${url.split("?")[0]} answered ${res.status}: ${answer.slice(0, 500)}`);
    return answer ? JSON.parse(answer) : {};
  };

  const files = await prepareFiles(dir);
  if (!files.has("/index.html")) throw new Error(`${dir} has no index.html; build the site first`);

  const version = await call("POST", `${api}/sites/${site}/versions`, { config: CONFIG });
  log(`Created version ${version.name} with ${files.size} files`);

  const listed = await call("POST", `${api}/${version.name}:populateFiles`, {
    files: Object.fromEntries([...files].map(([path, f]) => [path, f.hash])),
  });
  const byHash = new Map([...files.values()].map((f) => [f.hash, f.gzipped]));
  const required = listed.uploadRequiredHashes ?? [];
  for (const hash of required) {
    const bytes = byHash.get(hash);
    if (!bytes) throw new Error(`Firebase asked for a file that is not in ${dir} (${hash})`);
    await call("POST", `${listed.uploadUrl}/${hash}`, bytes);
  }
  log(`Uploaded ${required.length} new files`);

  await call("PATCH", `${api}/${version.name}?updateMask=status`, { status: "FINALIZED" });
  await call("POST", `${api}/sites/${site}/releases?versionName=${encodeURIComponent(version.name)}`, {});
  log(`Released ${version.name}`);
  return version.name;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { values } = parseArgs({ options: { site: { type: "string" }, project: { type: "string" }, dir: { type: "string" } } });
  if (!values.site || !values.project || !values.dir) {
    console.error("Usage: gcloud auth print-access-token | node scripts/deploy-site.mjs --site <id> --project <project> --dir <dir>");
    process.exit(2);
  }
  const token = (await text(process.stdin)).trim();
  if (!token) {
    console.error("No access token on stdin.");
    process.exit(2);
  }
  try {
    await deploySite({ site: values.site, project: values.project, dir: values.dir, token });
  } catch (e) {
    console.error(`Site deploy failed: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
