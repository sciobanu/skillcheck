// Candidate-facing bundle size: gzip of the .js and .css files reachable through static imports from the
// index.html entry plus the TakePage / TestPage chunks, read from the Vite manifest (fonts not counted).
// Usage: node scripts/candidate-bundle.mjs [--write-baseline | --check]
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "apps/web/dist");
const baselineFile = join(root, "scripts/candidate-bundle.baseline.json");
const ALLOWED_GROWTH = 61_440;
const TAKE_ENTRIES = ["src/pages/TakePage.tsx", "src/pages/take/TestPage.tsx"];

const manifest = JSON.parse(readFileSync(join(dist, ".vite/manifest.json"), "utf8"));
const roots = Object.keys(manifest).filter((k) => k === "index.html" || TAKE_ENTRIES.includes(manifest[k].src ?? k));
if (!roots.includes("index.html")) throw new Error("index.html entry missing from the manifest");

const files = new Set();
const seen = new Set();
const visit = (key) => {
  if (seen.has(key)) return;
  seen.add(key);
  const chunk = manifest[key];
  files.add(chunk.file);
  for (const css of chunk.css ?? []) files.add(css);
  for (const dep of chunk.imports ?? []) visit(dep);
};
roots.forEach(visit);

let gzipBytes = 0;
for (const f of files) {
  if (/\.(js|css)$/.test(f)) gzipBytes += gzipSync(readFileSync(join(dist, f))).length;
}
console.log(`candidate bundle: ${(gzipBytes / 1000).toFixed(1)} kB gzip`);

const mode = process.argv[2];
if (mode === "--write-baseline") {
  writeFileSync(baselineFile, JSON.stringify({ gzipBytes }) + "\n");
} else if (mode === "--check") {
  const base = JSON.parse(readFileSync(baselineFile, "utf8")).gzipBytes;
  if (gzipBytes > base + ALLOWED_GROWTH) {
    console.error(`over budget: ${gzipBytes} > ${base} + ${ALLOWED_GROWTH}`);
    process.exit(1);
  }
}
