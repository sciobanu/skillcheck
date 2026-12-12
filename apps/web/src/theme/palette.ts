import type { MantineColorsTuple } from "@mantine/core";
import { useEffect } from "react";
import { contrast } from "./contrast";
import { vettora } from "./mantine";

// Brand colour: one seed -> tonal palette (OKLCH). Ported from the prototype (index.html).
export type PaletteKey =
  | "pr" | "onpr" | "prc" | "onprc" | "sec" | "onsec" | "ter" | "terc" | "onterc"
  | "bg" | "sf" | "sc" | "sch" | "hero1" | "hero2";

type Pair = [light: string, dark: string];

const hexToRgb = (hex: string): [number, number, number] => {
  let h = String(hex).replace("#", "");
  if (h.length === 3) h = h.replace(/./g, "$&$&");
  const n = parseInt(h, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number];
};
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const delin = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function toOklch(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map(lin) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

function fromOklch(L: number, C: number, H: number): string {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  // Reduce chroma until the colour fits the sRGB gamut.
  for (let c = Math.max(0, C); ; c -= 0.004) {
    const cc = Math.max(0, c);
    const a = cc * Math.cos((H * Math.PI) / 180);
    const b = cc * Math.sin((H * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (cc <= 0 || rgb.every((v) => v >= -0.0005 && v <= 1.0005)) {
      return "#" + rgb.map((v) => Math.round(clamp(delin(clamp(v))) * 255).toString(16).padStart(2, "0")).join("");
    }
  }
}

export function palette(hex: string): Record<PaletteKey, Pair> {
  const [, C0, h] = toOklch(hex);
  const c = C0 < 0.02 ? 0 : C0;
  const t = (h + 55) % 360;
  const P = (l: number, x: number, hh = h) => fromOklch(l, Math.min(c, x), hh);
  const T = (l: number, x: number) => fromOklch(l, c ? x : 0, t);
  return {
    pr: [P(0.5, 0.21), P(0.82, 0.13)],
    onpr: ["#ffffff", P(0.27, 0.08)],
    prc: [P(0.92, 0.06), P(0.36, 0.12)],
    onprc: [P(0.26, 0.1), P(0.93, 0.04)],
    sec: [P(0.9, 0.05), P(0.36, 0.07)],
    onsec: [P(0.26, 0.06), P(0.92, 0.04)],
    ter: [T(0.55, 0.17), T(0.8, 0.12)],
    terc: [T(0.93, 0.05), T(0.36, 0.1)],
    onterc: [T(0.27, 0.08), T(0.93, 0.04)],
    bg: [P(0.985, 0.006), P(0.17, 0.008)],
    sf: ["#ffffff", P(0.21, 0.01)],
    sc: [P(0.955, 0.014), P(0.25, 0.012)],
    sch: [P(0.925, 0.018), P(0.29, 0.014)],
    hero1: [P(0.47, 0.2), P(0.42, 0.16)],
    hero2: [T(0.5, 0.19), T(0.44, 0.15)],
  };
}

export const DEFAULT_BRAND = "#4430f4";

// Lightness of the ten shades, light to dark; shade 6 is the brand's own primary (L 0.5). Chroma is capped per shade.
const SHADES: [l: number, maxChroma: number][] = [
  [0.972, 0.02], [0.945, 0.04], [0.89, 0.07], [0.82, 0.11], [0.74, 0.15],
  [0.62, 0.19], [0.5, 0.21], [0.45, 0.2], [0.39, 0.17], [0.33, 0.14],
];

/** Ten Mantine shades (light to dark) at the brand's hue; "" or the default brand gives the Vettora violet. */
export function brandTuple(hex: string): MantineColorsTuple {
  if (!hex || hex.toLowerCase() === DEFAULT_BRAND) return vettora;
  const [, C0, h] = toOklch(hex);
  const c = C0 < 0.02 ? 0 : C0;
  return SHADES.map(([l, x]) => fromOklch(l, Math.min(c, x), h)) as unknown as MantineColorsTuple;
}

/** The lightest shade (index 6 or more) that white text reads on (contrast 4.5), else the darkest-but-one, 9. */
export function readableShade(t: MantineColorsTuple): number {
  for (let i = 6; i < 9; i++) if (contrast("#ffffff", t[i]!) >= 4.5) return i;
  return 9;
}

/** The palette as CSS custom properties, e.g. `--pr: light-dark(…)`; "" means the default brand. */
export function brandVars(hex: string): Record<`--${PaletteKey}`, string> {
  return Object.fromEntries(
    Object.entries(palette(hex || DEFAULT_BRAND)).map(([k, [a, b]]) => [`--${k}`, `light-dark(${a},${b})`]),
  ) as Record<`--${PaletteKey}`, string>;
}

export function applyBrand(hex: string): void {
  let st = document.getElementById("brandcss");
  if (!st) {
    st = document.createElement("style");
    st.id = "brandcss";
    document.head.appendChild(st);
  }
  try {
    st.textContent =
      ":root{" +
      Object.entries(brandVars(hex))
        .map(([k, v]) => `${k}:${v}`)
        .join(";") +
      "}";
  } catch {
    st.textContent = "";
  }
}

/** Applies the brand colour ("" or none: the default) while the calling page shows. */
export const useBrand = (hex: string | undefined) => useEffect(() => applyBrand(hex || DEFAULT_BRAND), [hex]);
