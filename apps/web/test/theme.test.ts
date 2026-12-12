import { describe, expect, it } from "vitest";
import { contrast } from "../src/theme/contrast";
import { theme, vettora } from "../src/theme/mantine";

describe("Mantine theme", () => {
  it("uses the Vettora brand values", () => {
    expect(theme.primaryColor).toBe("brand");
    expect(theme.colors!.brand).toEqual(vettora);
    expect(vettora).toEqual(["#f5f3ff", "#eeebff", "#d9d3ff", "#b9adff", "#9585fb", "#6f5cf7", "#4430f4", "#3624d6", "#2b1cae", "#21168a"]);
    expect(theme.primaryShade).toEqual({ light: 6, dark: 4 });
    expect(theme.defaultRadius).toBe("md");
    expect(theme.radius).toEqual({ xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "32px" });
    expect(String(theme.fontFamily)).toMatch(/^"?Inter Variable/);
  });

  it("keeps text contrast at 4.5:1 or more", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 0);
    expect(contrast("#ffffff", vettora[6])).toBeGreaterThanOrEqual(4.5); // white on the filled button
    expect(contrast("#495057", "#ffffff")).toBeGreaterThanOrEqual(4.5); // dimmed text, light
    expect(contrast("#495057", "#f8f9fa")).toBeGreaterThanOrEqual(4.5); // dimmed text on the page background
    expect(contrast(vettora[4], "#242424")).toBeGreaterThanOrEqual(4.5); // primary text on the dark body
  });
});
