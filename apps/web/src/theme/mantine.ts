import {
  defaultVariantColorsResolver,
  getPrimaryShade,
  type CSSVariablesResolver,
  type MantineColorsTuple,
  type MantineThemeOverride,
  type VariantColorsResolver,
} from "@mantine/core";
import { contrast, mix, readableOn } from "./contrast";

// Vettora violet; shade 6 is the brand colour #4430f4.
export const vettora: MantineColorsTuple = [
  "#f5f3ff", "#eeebff", "#d9d3ff", "#b9adff", "#9585fb", "#6f5cf7", "#4430f4", "#3624d6", "#2b1cae", "#21168a",
];

const inputs = { defaultProps: { size: "md" } };

/**
 * Mantine picks the text of a filled primary part once, from the light scheme's shade; the filled colour itself
 * follows the scheme. Filled primary parts take the per-scheme `--mantine-primary-color-contrast` instead, and the
 * white variant the primary shade that reads on white (see cssVariablesResolver).
 */
const variantColorResolver: VariantColorsResolver = (input) => {
  const out = defaultVariantColorsResolver(input);
  // Components pass `color || theme.primaryColor`; an explicit gradient is left alone.
  if (input.color !== input.theme.primaryColor || input.variant === "gradient") return out;
  if (input.variant === "filled") return { ...out, color: "var(--mantine-primary-color-contrast)", hoverColor: "var(--mantine-primary-color-contrast)" };
  if (input.variant === "white") return { ...out, color: "var(--brand-on-white)", hoverColor: "var(--brand-on-white)" };
  return out;
};

/**
 * Theme vars for a Checkbox/Radio tick on the primary colour: unless it has its own colour, tick colour or variant.
 * `selector` is where the component reads its vars: `root` for Checkbox and Radio, `indicator` for their Indicator.
 */
const tickOnPrimary =
  (key: "--checkbox-icon-color" | "--radio-icon-color", selector: "root" | "indicator" = "root") =>
  (_t: unknown, p: { color?: string; iconColor?: string; variant?: string }) =>
    p.color || p.iconColor || (p.variant && p.variant !== "filled") ? { [selector]: {} } : { [selector]: { [key]: "var(--mantine-primary-color-contrast)" } };

export const theme: MantineThemeOverride = {
  primaryColor: "brand",
  primaryShade: { light: 6, dark: 4 },
  colors: { brand: vettora, vettora },
  autoContrast: true,
  variantColorResolver,
  fontFamily: '"Inter Variable", system-ui, -apple-system, "Segoe UI", sans-serif',
  headings: {
    fontWeight: "700",
    sizes: {
      h1: { fontSize: "42px", lineHeight: "1.15" },
      h2: { fontSize: "22px", lineHeight: "1.3" },
    },
  },
  radius: { xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "32px" },
  defaultRadius: "md",
  // Plain objects (not Component.extend) so the theme does not pull @mantine/dates into the entry chunk.
  components: {
    Button: { defaultProps: { radius: "xl", size: "md" } },
    Badge: { defaultProps: { variant: "light", radius: "xl", tt: "none" } },
    TextInput: inputs,
    Textarea: inputs,
    Select: inputs,
    MultiSelect: inputs,
    NumberInput: inputs,
    DateTimePicker: inputs,
    DatePickerInput: inputs,
    // White on the grey page in the light scheme (theme/surfaces.css).
    Paper: { defaultProps: { withBorder: true, radius: "lg" }, classNames: { root: "surface" } },
    Card: { classNames: { root: "surface" } },
    Modal: {
      defaultProps: { centered: true, radius: "lg", withCloseButton: false, closeOnClickOutside: false },
      classNames: { content: "surface" },
    },
    Menu: { defaultProps: { radius: "md", shadow: "md" } },
    Table: { defaultProps: { verticalSpacing: "sm", highlightOnHover: true } },
    Tabs: { defaultProps: { variant: "default" } },
    // The active page and step numbers sit on the filled primary colour: the per-scheme text colour, as filled parts.
    Pagination: {
      vars: (_t: unknown, p: { color?: string }) => (p.color ? { root: {} } : { root: { "--pagination-active-color": "var(--mantine-primary-color-contrast)" } }),
    },
    Stepper: {
      vars: (_t: unknown, p: { color?: string }) => (p.color ? { root: {} } : { root: { "--stepper-icon-color": "var(--mantine-primary-color-contrast)" } }),
    },
    // The tick of a checked Checkbox or Radio sits on the filled primary colour too.
    Checkbox: { vars: tickOnPrimary("--checkbox-icon-color") },
    CheckboxIndicator: { vars: tickOnPrimary("--checkbox-icon-color", "indicator") },
    Radio: { vars: tickOnPrimary("--radio-icon-color") },
    RadioIndicator: { vars: tickOnPrimary("--radio-icon-color", "indicator") },
  },
};

/** Mantine's dark-scheme background of a light-variant element: the darkest shade, darkened by half. */
export const darkLightBg = (c: MantineColorsTuple): string => mix(c[9], "#000000", 0.5);

/**
 * Text of the `light` variant (Alert, Badge, ...) is shade 9 on shade 1 (light scheme) or shade 0 on a dark wash
 * (dark scheme); yellow, orange and green fall below 4.5:1, so every colour is nudged until it reaches it.
 */
export const cssVariablesResolver: CSSVariablesResolver = (t) => {
  const light: Record<string, string> = { "--mantine-color-dimmed": "#495057", "--mantine-color-body": "#f8f9fa" };
  const dark: Record<string, string> = { "--mantine-color-dimmed": t.colors.dark[1] };
  for (const [name, c] of Object.entries(t.colors)) {
    if (name === "dark") continue;
    light[`--mantine-color-${name}-light-color`] = readableOn(c[9], c[1], "#000000");
    dark[`--mantine-color-${name}-light-color`] = readableOn(c[0], darkLightBg(c), "#ffffff");
  }
  // Text on the filled primary colour of each scheme: black or white, whichever reads better (one always reaches 4.5).
  const primary = t.colors[t.primaryColor]!;
  const onFilled = (bg: string) => (contrast("#ffffff", bg) >= contrast("#000000", bg) ? "#ffffff" : "#000000");
  light["--mantine-primary-color-contrast"] = onFilled(primary[getPrimaryShade(t, "light")]!);
  dark["--mantine-primary-color-contrast"] = onFilled(primary[getPrimaryShade(t, "dark")]!);
  // Primary text on a white surface (the white button) in both schemes: the light scheme's shade, made readable.
  const onWhite = readableOn(primary[getPrimaryShade(t, "light")]!, "#ffffff", "#000000");
  light["--brand-on-white"] = onWhite;
  dark["--brand-on-white"] = onWhite;
  return { variables: {}, light, dark };
};
