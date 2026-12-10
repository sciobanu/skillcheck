// Production build: pnpm --filter @skillcheck/api build [outDir]
import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const outDir = process.argv[2] ?? here("./dist");

rmSync(outDir, { recursive: true, force: true });

await build({
  entryPoints: [here("./src/server.ts"), here("./src/migrate.ts"), here("./src/sweep.ts")],
  outdir: outDir,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  // Native module: installed next to the bundle at runtime.
  external: ["@node-rs/argon2"],
  // Some bundled dependencies are CommonJS and call require().
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  logLevel: "warning",
});

cpSync(here("./drizzle"), `${outDir}/drizzle`, { recursive: true });
cpSync(here("./src/db/rls.sql"), `${outDir}/rls.sql`);
