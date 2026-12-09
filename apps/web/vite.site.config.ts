// Build of the public landing page as a static site (Firebase Hosting), apart from the app.
//   vite build --config vite.site.config.ts                                     -> dist-site/ (client)
//   vite build --config vite.site.config.ts --ssr src/site/entry-server.tsx     -> prerenders dist-site/index.html
// VITE_APP_URL is the app the calls to action open; VITE_SITE_URL is the site's own address
// (canonical link, Open Graph, robots.txt, sitemap.xml). Neither has a trailing slash.
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const trim = (u: string) => u.replace(/\/+$/, "");
const appUrl = trim(process.env.VITE_APP_URL || "http://localhost:5173");
const siteUrl = trim(process.env.VITE_SITE_URL || "http://localhost:4173");

const outDir = resolve(import.meta.dirname, "dist-site");
const ssrOutDir = resolve(import.meta.dirname, "dist-site-ssr");

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const NOT_FOUND = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found · Vettora</title>
<link rel="icon" href="/brand/vettora-icon.svg" type="image/svg+xml">
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121a33;color:#f5f7ff;font:17px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;text-align:center}
main{padding:24px}img{width:120px;height:auto}h1{font-size:28px;margin:16px 0 8px}a{color:#5fe9f3}
</style>
</head>
<body>
<main>
<img src="/brand/vettora-icon.svg" alt="" width="350" height="244">
<h1>Page not found</h1>
<p>There is nothing at this address. <a href="/">Go to the Vettora home page</a>.</p>
</main>
</body>
</html>
`;

/** Puts the site's own address into site.html. */
function siteUrlInHtml(): Plugin {
  return {
    name: "vettora-site-url",
    transformIndexHtml: { order: "pre", handler: (html) => html.replaceAll("__SITE_URL__", escapeXml(siteUrl)) },
  };
}

/** After the SSR build: renders the landing page into index.html and writes the other static files. */
function prerender(): Plugin {
  return {
    name: "vettora-prerender",
    apply: (_config, env) => env.isSsrBuild === true,
    async closeBundle() {
      const entry = (await readdir(ssrOutDir)).find((f) => /^entry-server\.m?js$/.test(f));
      if (!entry) throw new Error(`entry-server.js not found in ${ssrOutDir}`);
      const { render } = (await import(pathToFileURL(resolve(ssrOutDir, entry)).href)) as { render: () => string };

      const template = await readFile(resolve(outDir, "site.html"), "utf8");
      if (!template.includes("<!--landing-->")) throw new Error("site.html has no <!--landing--> placeholder");
      await writeFile(resolve(outDir, "index.html"), template.replace("<!--landing-->", () => render()));
      await rm(resolve(outDir, "site.html"));

      await writeFile(resolve(outDir, "404.html"), NOT_FOUND);
      await writeFile(resolve(outDir, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`);
      await writeFile(
        resolve(outDir, "sitemap.xml"),
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${escapeXml(siteUrl)}/</loc></url>\n</urlset>\n`,
      );
      await rm(ssrOutDir, { recursive: true, force: true });
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), siteUrlInHtml(), prerender()],
  define: { "import.meta.env.VITE_APP_URL": JSON.stringify(appUrl) },
  build: isSsrBuild
    ? { outDir: ssrOutDir, emptyOutDir: true, copyPublicDir: false }
    : { outDir, emptyOutDir: true, rollupOptions: { input: resolve(import.meta.dirname, "site.html") } },
}));
