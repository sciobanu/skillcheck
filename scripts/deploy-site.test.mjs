// node --test scripts/deploy-site.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { CONFIG, deploySite, prepareFiles } from "./deploy-site.mjs";

const TOKEN = "TEST-SECRET-TOKEN";
let dir;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "deploy-site-"));
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "index.html"), "<!doctype html><h1>Hello</h1>");
  await writeFile(join(dir, "assets", "site-abc.js"), "console.log(1)");
});
after(() => rm(dir, { recursive: true, force: true }));

test("the hosting config uses clean urls", () => {
  assert.equal(CONFIG.cleanUrls, true);
});

test("files are keyed by site path and hashed after gzip", async () => {
  const files = await prepareFiles(dir);

  assert.deepEqual([...files.keys()], ["/assets/site-abc.js", "/index.html"]);
  const index = files.get("/index.html");
  assert.equal(gunzipSync(index.gzipped).toString(), "<!doctype html><h1>Hello</h1>");
  assert.equal(index.hash, createHash("sha256").update(index.gzipped).digest("hex"));
  assert.match(index.hash, /^[0-9a-f]{64}$/);
  // The same content gives the same hash, so Firebase can skip files it already has.
  assert.equal((await prepareFiles(dir)).get("/index.html").hash, index.hash);
});

test("creates a version, uploads only what Firebase asks for, finalizes and releases", async () => {
  const files = await prepareFiles(dir);
  const indexHash = files.get("/index.html").hash;
  const calls = [];

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    calls.push({ method: req.method, url: req.url, headers: req.headers, body });
    const reply = (o) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
    if (req.url === "/v1beta1/sites/my-site/versions") return reply({ name: "sites/my-site/versions/v1" });
    if (req.url.endsWith(":populateFiles"))
      return reply({ uploadRequiredHashes: [indexHash], uploadUrl: `http://localhost:${server.address().port}/upload/v1/files` });
    if (req.url.startsWith("/upload/")) return res.writeHead(200).end();
    return reply({ name: "ok" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const logged = [];
  try {
    await deploySite({
      site: "my-site",
      project: "my-project",
      dir,
      token: TOKEN,
      api: `http://localhost:${server.address().port}/v1beta1`,
      log: (m) => logged.push(m),
    });
  } finally {
    server.close();
  }

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      "POST /v1beta1/sites/my-site/versions",
      "POST /v1beta1/sites/my-site/versions/v1:populateFiles",
      `POST /upload/v1/files/${indexHash}`,
      "PATCH /v1beta1/sites/my-site/versions/v1?updateMask=status",
      "POST /v1beta1/sites/my-site/releases?versionName=sites%2Fmy-site%2Fversions%2Fv1",
    ],
  );
  for (const c of calls) {
    assert.equal(c.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(c.headers["x-goog-user-project"], "my-project");
  }
  assert.deepEqual(JSON.parse(calls[1].body).files, {
    "/assets/site-abc.js": files.get("/assets/site-abc.js").hash,
    "/index.html": indexHash,
  });
  assert.equal(calls[2].headers["content-type"], "application/octet-stream");
  assert.equal(gunzipSync(calls[2].body).toString(), "<!doctype html><h1>Hello</h1>");
  assert.deepEqual(JSON.parse(calls[3].body), { status: "FINALIZED" });
  assert.ok(!logged.join("\n").includes(TOKEN), "the token must never be logged");
});

test("an API error stops the deploy without showing the token", async () => {
  const server = createServer((_req, res) => res.writeHead(403).end('{"error":"denied"}'));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    await assert.rejects(
      deploySite({ site: "s", project: "p", dir, token: TOKEN, api: `http://localhost:${server.address().port}`, log: () => {} }),
      (e) => /answered 403/.test(e.message) && !e.message.includes(TOKEN),
    );
  } finally {
    server.close();
  }
});
