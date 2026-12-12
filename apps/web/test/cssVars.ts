import { DEFAULT_THEME, defaultCssVariablesResolver, mergeMantineTheme, type MantineTheme, type MantineThemeOverride } from "@mantine/core";
import { cssVariablesResolver } from "../src/theme/mantine";

export type Scheme = "light" | "dark";
export type SchemeVars = Record<Scheme, Record<string, string>>;

/** The CSS variables MantineProvider writes for each scheme, with the app's resolver applied over Mantine's defaults. */
export function schemeVars(override: MantineThemeOverride): SchemeVars {
  const t: MantineTheme = mergeMantineTheme(DEFAULT_THEME, override);
  const def = defaultCssVariablesResolver(t);
  const own = cssVariablesResolver(t);
  const base = { ...def.variables, ...own.variables };
  return { light: { ...base, ...def.light, ...own.light }, dark: { ...base, ...def.dark, ...own.dark } };
}

/** Splits `a, b` at its top-level comma (one not inside brackets). */
function splitTop(s: string): [string, string | undefined] {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
  }
  return [s.trim(), undefined];
}

/**
 * The #rrggbb colour a CSS value comes to in a scheme: follows `var(--x, fallback)` through the variables and takes
 * the scheme's half of `light-dark(a, b)`. Short `#rgb` comes back as `#rrggbb` (contrast() reads six digits only).
 */
export function resolveColor(value: string, vars: SchemeVars, scheme: Scheme): string {
  const v = value.trim();
  const fn = /^(var|light-dark)\((.*)\)$/s.exec(v);
  if (fn) {
    const [a, b] = splitTop(fn[2]!);
    if (fn[1] === "light-dark") return resolveColor(scheme === "light" ? a : b!, vars, scheme);
    const next = vars[scheme][a] ?? b;
    if (next === undefined) throw new Error(`${a} is not set in ${scheme}`);
    return resolveColor(next, vars, scheme);
  }
  // Mantine's darken() writes rgba(r, g, b, 1).
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*1)?\)$/.exec(v);
  if (rgb) return `#${rgb.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  if (!/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`not a #rrggbb colour: ${v}`);
  return v.toLowerCase();
}
