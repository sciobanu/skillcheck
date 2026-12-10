import { renderToString } from "react-dom/server";
import { pageFor } from "./pages";

export { SITE_PAGES } from "./pages";

/** Prerenders the page at `path` at build time (see vite.site.config.ts). */
export function render(path: string): string {
  return renderToString(pageFor(path).render());
}
