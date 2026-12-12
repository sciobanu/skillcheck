import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mergeThemeOverrides } from "@mantine/core";
import { describe, expect, it } from "vitest";
import { contrast } from "../src/theme/contrast";
import { theme } from "../src/theme/mantine";
import { brandTuple, readableShade } from "../src/theme/palette";
import { resolveColor, schemeVars } from "./cssVars";

const css = readFileSync(resolve(process.cwd(), "src/pages/projects/calendar.css"), "utf8");

/** The value of `prop` in the rule for exactly `selector` in calendar.css. */
function declared(selector: string, prop: string): string {
  const rule = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").find((r) => r.split("{")[0]!.trim() === selector);
  const value = rule && new RegExp(`(?:^|[;{\\s])${prop}:\\s*([^;]+);`).exec(rule)?.[1];
  if (!value) throw new Error(`${selector} { ${prop} } not found`);
  return value.trim();
}

// A weekend day number sits on the card, on the picked day's light primary wash, or on today's cell.
describe.each(["#ffd43b", "#4430f4", "#1a1b1e"])("calendar weekend day numbers, brand %s", (brand) => {
  const t = brandTuple(brand);
  const vars = schemeVars(mergeThemeOverrides(theme, { colors: { brand: t }, primaryShade: { light: readableShade(t) as 6 | 7 | 8 | 9, dark: 4 } }));
  const weekend = declared(".cal-day[data-weekend]", "color");
  const picked = declared(".cal-day[data-picked],\n.cal-day[data-picked]:hover", "background-color");
  it.each(["light", "dark"] as const)("read on a plain and a picked day in %s", (scheme) => {
    const card = scheme === "light" ? "var(--mantine-color-white)" : "var(--mantine-color-dark-7)";
    for (const bg of [card, picked])
      expect(contrast(resolveColor(weekend, vars, scheme), resolveColor(bg, vars, scheme)), bg).toBeGreaterThanOrEqual(4.5);
  });
});
