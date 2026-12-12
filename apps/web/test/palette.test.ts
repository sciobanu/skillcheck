import { afterEach, describe, expect, it } from "vitest";
import { contrast } from "../src/theme/contrast";
import { vettora } from "../src/theme/mantine";
import { applyBrand, brandTuple, DEFAULT_BRAND, palette, readableShade } from "../src/theme/palette";

const KEYS = ["pr", "onpr", "prc", "onprc", "sec", "onsec", "ter", "terc", "onterc", "bg", "sf", "sc", "sch", "hero1", "hero2"];

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe("palette", () => {
  it("returns light and dark hex values for every key", () => {
    const p = palette("#00897b");
    expect(Object.keys(p).sort()).toEqual([...KEYS].sort());
    for (const [l, d] of Object.values(p)) {
      expect(l).toMatch(/^#[0-9a-f]{6}$/);
      expect(d).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("gives a neutral palette for a grey brand", () => {
    const [r, g, b] = rgb(palette("#777777").pr[0]);
    expect(Math.abs(r! - g!)).toBeLessThanOrEqual(2);
    expect(Math.abs(g! - b!)).toBeLessThanOrEqual(2);
  });

  it("matches the prototype for the default brand", () => {
    expect(palette("#0b57d0").onpr[0]).toBe("#ffffff");
    expect(palette("#0b57d0").sf[0]).toBe("#ffffff");
  });

  it("applyBrand writes the #brandcss style element with light-dark variables", () => {
    applyBrand("#00897b");
    const css = document.getElementById("brandcss")?.textContent ?? "";
    expect(css).toMatch(/^:root\{--pr:light-dark\(#[0-9a-f]{6},#[0-9a-f]{6}\)/);
    expect(css).toContain("--hero2:light-dark(");
    applyBrand("#0b57d0");
    expect(document.querySelectorAll("#brandcss")).toHaveLength(1);
  });

  it("uses violet as the default brand", () => {
    expect(DEFAULT_BRAND).toBe("#4430f4");
    expect(brandTuple("")).toEqual(vettora);
    expect(brandTuple("#4430f4")).toEqual(vettora);
  });

  it("builds a readable ten-shade tuple for any brand", () => {
    for (const hex of ["#0b57d0", "#ffd43b", "#a5d8ff", "#ffffff", "#000000", "#888888", "#e03131"]) {
      const t = brandTuple(hex);
      expect(t).toHaveLength(10);
      expect(t[6]).toBe(palette(hex).pr[0]);
      expect(contrast("#ffffff", t[readableShade(t)]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t[4]!, "#242424")).toBeGreaterThanOrEqual(4.5);
      for (let i = 1; i < 10; i++) expect(contrast("#ffffff", t[i]!)).toBeGreaterThanOrEqual(contrast("#ffffff", t[i - 1]!));
    }
  });
});

afterEach(() => document.getElementById("brandcss")?.remove());
