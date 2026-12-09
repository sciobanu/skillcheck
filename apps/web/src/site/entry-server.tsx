import { renderToString } from "react-dom/server";
import { Landing } from "../pages/landing/Landing";
import { APP_URL } from "./appUrl";

/** Prerenders the landing page at build time (see vite.site.config.ts). */
export function render(): string {
  return renderToString(<Landing appUrl={APP_URL} />);
}
