import { Badge, Button, Checkbox, DEFAULT_THEME, MantineProvider, Radio, mergeMantineTheme, mergeThemeOverrides } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { contrast } from "../src/theme/contrast";
import { cssVariablesResolver, darkLightBg, theme, vettora } from "../src/theme/mantine";
import { brandTuple, readableShade } from "../src/theme/palette";
import { resolveColor, schemeVars } from "./cssVars";
import { renderWithTheme } from "./render";

describe("Mantine theme", () => {
  it("keeps badge text in sentence case", () => {
    renderWithTheme(<Badge data-testid="badge">Sentence case</Badge>);
    expect(screen.getByTestId("badge")).toHaveStyle({ textTransform: "none" });
  });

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

  // Mantine's light variant: shade 1 behind shade 9 (light scheme); a dark wash behind shade 0 (dark scheme).
  // A variable the theme sets wins over those defaults.
  const full = mergeMantineTheme(DEFAULT_THEME, theme);
  const vars = cssVariablesResolver(full);
  it.each(["gray", "yellow", "blue", "grape", "red", "green", "orange", "brand"])("%s light-variant text is readable in both schemes", (name) => {
    const c = full.colors[name]!;
    const key = `--mantine-color-${name}-light-color`;
    expect(contrast((vars.light as Record<string, string>)[key] ?? c[9], c[1]), "light").toBeGreaterThanOrEqual(4.5);
    expect(contrast((vars.dark as Record<string, string>)[key] ?? c[0], darkLightBg(c)), "dark").toBeGreaterThanOrEqual(4.5);
  });

  // Input.css: the input is white (light) or dark.6 (dark); its error text and the text typed into an invalid input use
  // --mantine-color-error, its placeholder --mantine-color-placeholder. Error text under a field sits on a card or the page.
  const app = schemeVars(theme);
  const fields = { light: ["var(--mantine-color-white)", "#f8f9fa"], dark: ["var(--mantine-color-dark-6)", "var(--mantine-color-dark-7)"] } as const;
  it.each(["light", "dark"] as const)("error text reads on fields, cards and the page in %s", (scheme) => {
    for (const bg of fields[scheme])
      expect(contrast(resolveColor("var(--mantine-color-error)", app, scheme), resolveColor(bg, app, scheme)), bg).toBeGreaterThanOrEqual(4.5);
  });
  it.each(["light", "dark"] as const)("placeholder text reads on the input in %s", (scheme) => {
    const input = resolveColor(fields[scheme][0], app, scheme);
    expect(contrast(resolveColor("var(--mantine-color-placeholder)", app, scheme), input)).toBeGreaterThanOrEqual(4.5);
  });

  // Filled primary parts (Button, ActionIcon, Badge, ThemeIcon) and the white button's text, for pale, mid and dark
  // company colours, in the theme BrandScope builds.
  describe.each(["#ffd43b", "#4430f4", "#1a1b1e"])("brand %s", (brand) => {
    const t = brandTuple(brand);
    const scopedOverride = mergeThemeOverrides(theme, { colors: { brand: t }, primaryShade: { light: readableShade(t) as 6 | 7 | 8 | 9, dark: 4 } });
    const scoped = mergeMantineTheme(DEFAULT_THEME, scopedOverride);
    const v = cssVariablesResolver(scoped) as { light: Record<string, string>; dark: Record<string, string> };
    const shade = { light: t[readableShade(t)]!, dark: t[4]! };
    it.each(["light", "dark"] as const)("filled text reads on the filled colour in %s", (scheme) => {
      expect(contrast(v[scheme]["--mantine-primary-color-contrast"]!, shade[scheme])).toBeGreaterThanOrEqual(4.5);
    });
    it.each(["light", "dark"] as const)("primary text on a white button reads in %s", (scheme) => {
      expect(contrast(v[scheme]["--brand-on-white"]!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    });
    // Checkbox and Radio work out their tick colour themselves (from the light shade), not through the variant resolver.
    // Each component reads its vars from its own selector: Checkbox and Radio from `root`, the indicators from `indicator`.
    const iconVars = [
      ["Checkbox", "root", "--checkbox-icon-color"],
      ["CheckboxIndicator", "indicator", "--checkbox-icon-color"],
      ["Radio", "root", "--radio-icon-color"],
      ["RadioIndicator", "indicator", "--radio-icon-color"],
    ] as const;
    const all = schemeVars(scopedOverride);
    it.each(iconVars.flatMap(([c, sel, key]) => (["light", "dark"] as const).map((s) => [c, sel, key, s] as const)))(
      "%s tick (%s, %s) reads on the filled colour in %s",
      (component, selector, key, scheme) => {
        const vars = (scoped.components[component]!.vars as (t: unknown, p: object) => Record<string, Record<string, string>>)(scoped, {});
        expect(contrast(resolveColor(String(vars[selector]?.[key]), all, scheme), shade[scheme])).toBeGreaterThanOrEqual(4.5);
      },
    );
    // What the rendered indicators carry, resolved per scheme (the candidate's practice question uses Radio.Indicator).
    it.each(["light", "dark"] as const)("a checked Radio.Indicator and Checkbox.Indicator show a readable tick in %s", (scheme) => {
      render(
        <MantineProvider theme={scopedOverride} env="test">
          <Radio.Indicator checked data-testid="radio" />
          <Checkbox.Indicator checked data-testid="checkbox" />
        </MantineProvider>,
      );
      for (const name of ["radio", "checkbox"]) {
        const style = screen.getByTestId(name).style;
        expect(style.getPropertyValue(`--${name}-icon-color`), name).toBe("var(--mantine-primary-color-contrast)");
        const bg = resolveColor(style.getPropertyValue(`--${name}-color`) || "var(--mantine-primary-color-filled)", all, scheme);
        expect(contrast(resolveColor(style.getPropertyValue(`--${name}-icon-color`), all, scheme), bg), name).toBeGreaterThanOrEqual(4.5);
      }
    });
    it("a Checkbox with its own colour or the light variant keeps Mantine's tick colour", () => {
      const vars = scoped.components.Checkbox!.vars as (t: unknown, p: object) => { root: Record<string, string> };
      expect(vars(scoped, { color: "red" }).root["--checkbox-icon-color"]).toBeUndefined();
      expect(vars(scoped, { iconColor: "red" }).root["--checkbox-icon-color"]).toBeUndefined();
      expect(vars(scoped, { variant: "light" }).root["--checkbox-icon-color"]).toBeUndefined();
    });
    it("filled primary parts take their text colour from the per-scheme variable", () => {
      // Components pass `color || theme.primaryColor`.
      expect(scoped.variantColorResolver({ color: "brand", theme: scoped, variant: "filled" }).color).toBe("var(--mantine-primary-color-contrast)");
      expect(scoped.variantColorResolver({ color: "brand", theme: scoped, variant: "filled" }).hoverColor).toBe("var(--mantine-primary-color-contrast)");
      expect(scoped.variantColorResolver({ color: "brand", theme: scoped, variant: "white" }).color).toBe("var(--brand-on-white)");
      expect(scoped.variantColorResolver({ color: "red", theme: scoped, variant: "filled" }).color).not.toContain("primary");
    });
    // Every theme colour as a filled and an outline Button, as rendered: the vars it carries, resolved per scheme.
    // Outline text sits on a card or the page.
    const colours = Object.keys(scoped.colors).filter((n) => n !== "dark");
    const surfaces = { light: ["#ffffff", "#f8f9fa"], dark: ["var(--mantine-color-dark-6)", "var(--mantine-color-dark-7)"] };
    it.each(["light", "dark"] as const)("filled and outline buttons of every colour read in %s", (scheme) => {
      render(
        <MantineProvider theme={scopedOverride} env="test">
          {colours.map((c) => (
            <Button key={`f-${c}`} color={c} data-testid={`filled-${c}`}>
              {c}
            </Button>
          ))}
          {colours.map((c) => (
            <Button key={`o-${c}`} color={c} variant="outline" data-testid={`outline-${c}`}>
              {c}
            </Button>
          ))}
        </MantineProvider>,
      );
      const low: string[] = [];
      const check = (what: string, fg: string, bg: string) => {
        const ratio = contrast(fg, bg);
        if (ratio < 4.5) low.push(`${what}: ${fg} on ${bg} = ${ratio.toFixed(2)}`);
      };
      for (const c of colours) {
        const filled = screen.getByTestId(`filled-${c}`).style;
        const outline = screen.getByTestId(`outline-${c}`).style;
        const get = (s: CSSStyleDeclaration, key: string) => resolveColor(s.getPropertyValue(key), all, scheme);
        check(`filled ${c}`, get(filled, "--button-color"), get(filled, "--button-bg"));
        // Button.css: `color: var(--button-hover-color, var(--button-color))` on hover.
        const hoverText = filled.getPropertyValue("--button-hover-color") ? get(filled, "--button-hover-color") : get(filled, "--button-color");
        check(`filled ${c} hover`, hoverText, get(filled, "--button-hover"));
        for (const bg of surfaces[scheme]) check(`outline ${c}`, get(outline, "--button-color"), resolveColor(bg, all, scheme));
      }
      expect(low).toEqual([]);
    });
  });
});
