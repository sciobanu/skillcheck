// Build of the public landing page as a static site (Firebase Hosting), apart from the app.
//   vite build --config vite.site.config.ts                                     -> dist-site/ (client)
//   vite build --config vite.site.config.ts --ssr src/site/entry-server.tsx     -> prerenders dist-site/*.html
// VITE_APP_URL is the app the calls to action open; VITE_SITE_URL is the site's own address
// (canonical link, Open Graph, robots.txt, sitemap.xml); VITE_DATA_REGION is the Google Cloud region
// the legal pages name as the place of storage. A production build needs all three; the dev
// server and preview fall back to http://localhost:5173 (the app), http://localhost:4173 (the site)
// and europe-west1.
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const trim = (u: string) => u.replace(/\/+$/, "");
const DEFAULTS = { VITE_APP_URL: "http://localhost:5173", VITE_SITE_URL: "http://localhost:4173", VITE_DATA_REGION: "europe-west1" };

/** The app and site addresses and the data region; a production build refuses to fall back to the defaults. */
function urls(productionBuild: boolean) {
  const missing = Object.keys(DEFAULTS).filter((k) => !process.env[k]);
  if (productionBuild && missing.length > 0) {
    throw new Error(
      `Set ${missing.join(" and ")} for the site build, e.g. VITE_APP_URL=https://app.example.com VITE_SITE_URL=https://example.com VITE_DATA_REGION=europe-west1 ` +
        "(for a local build: VITE_APP_URL=http://localhost:5173 VITE_SITE_URL=http://localhost:4173 VITE_DATA_REGION=europe-west1).",
    );
  }
  return {
    appUrl: trim(process.env.VITE_APP_URL || DEFAULTS.VITE_APP_URL),
    siteUrl: trim(process.env.VITE_SITE_URL || DEFAULTS.VITE_SITE_URL),
    dataRegion: process.env.VITE_DATA_REGION || DEFAULTS.VITE_DATA_REGION,
  };
}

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
function siteUrlInHtml(siteUrl: string): Plugin {
  return {
    name: "vettora-site-url",
    transformIndexHtml: { order: "pre", handler: (html) => html.replaceAll("__SITE_URL__", escapeXml(siteUrl)) },
  };
}

/** The template with the page's title and address in place of the landing page's. */
function forPage(template: string, page: { path: string; title: string }, siteUrl: string): string {
  if (page.path === "/") return template;
  const title = escapeXml(page.title);
  const url = escapeXml(`${siteUrl}${page.path}`);
  return template
    .replace(/<title>.*?<\/title>/, () => `<title>${title}</title>`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, (_m, p1) => `${p1}${title}"`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, (_m, p1) => `${p1}${url}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, (_m, p1) => `${p1}${url}"`);
}

/** After the SSR build: renders every page into its own HTML file and writes the other static files. */
function prerender(siteUrl: string): Plugin {
  return {
    name: "vettora-prerender",
    apply: (_config, env) => env.isSsrBuild === true,
    async closeBundle() {
      const entry = (await readdir(ssrOutDir)).find((f) => /^entry-server\.m?js$/.test(f));
      if (!entry) throw new Error(`entry-server.js not found in ${ssrOutDir}`);
      const { render, SITE_PAGES } = (await import(pathToFileURL(resolve(ssrOutDir, entry)).href)) as {
        render: (path: string) => string;
        SITE_PAGES: { path: string; title: string }[];
      };

      const template = await readFile(resolve(outDir, "site.html"), "utf8");
      if (!template.includes("<!--landing-->")) throw new Error("site.html has no <!--landing--> placeholder");
      for (const page of SITE_PAGES) {
        const file = page.path === "/" ? "index.html" : `${page.path.slice(1)}.html`;
        await writeFile(resolve(outDir, file), forPage(template, page, siteUrl).replace("<!--landing-->", () => render(page.path)));
      }
      await rm(resolve(outDir, "site.html"));

      await writeFile(resolve(outDir, "404.html"), NOT_FOUND);
      await writeFile(resolve(outDir, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`);
      await writeFile(
        resolve(outDir, "sitemap.xml"),
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${SITE_PAGES.map((p) => `  <url><loc>${escapeXml(siteUrl + p.path)}</loc></url>\n`).join("")}</urlset>\n`,
      );
      await rm(ssrOutDir, { recursive: true, force: true });
    },
  };
}

export default defineConfig(({ command, mode, isSsrBuild }) => {
  const { appUrl, siteUrl, dataRegion } = urls(command === "build" && mode === "production");
  return {
    plugins: [react(), siteUrlInHtml(siteUrl), prerender(siteUrl)],
    define: {
      "import.meta.env.VITE_APP_URL": JSON.stringify(appUrl),
      "import.meta.env.VITE_DATA_REGION": JSON.stringify(dataRegion),
      __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()),
    },
    build: isSsrBuild
      ? { outDir: ssrOutDir, emptyOutDir: true, copyPublicDir: false }
      : { outDir, emptyOutDir: true, rollupOptions: { input: resolve(import.meta.dirname, "site.html") } },
  };
});
