import type { CSSVariablesResolver, MantineColorsTuple, MantineThemeOverride } from "@mantine/core";

// Vettora violet; shade 6 is the brand colour #4430f4.
export const vettora: MantineColorsTuple = [
  "#f5f3ff", "#eeebff", "#d9d3ff", "#b9adff", "#9585fb", "#6f5cf7", "#4430f4", "#3624d6", "#2b1cae", "#21168a",
];

const inputs = { defaultProps: { size: "md" } };

export const theme: MantineThemeOverride = {
  primaryColor: "brand",
  primaryShade: { light: 6, dark: 4 },
  colors: { brand: vettora, vettora },
  autoContrast: true,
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
    Badge: { defaultProps: { variant: "light", radius: "xl" } },
    TextInput: inputs,
    Textarea: inputs,
    Select: inputs,
    MultiSelect: inputs,
    NumberInput: inputs,
    DateTimePicker: inputs,
    DatePickerInput: inputs,
    Paper: { defaultProps: { withBorder: true, radius: "lg" } },
    Modal: { defaultProps: { centered: true, radius: "lg", withCloseButton: false, closeOnClickOutside: false } },
    Menu: { defaultProps: { radius: "md", shadow: "md" } },
    Table: { defaultProps: { verticalSpacing: "sm", highlightOnHover: true } },
    Tabs: { defaultProps: { variant: "default" } },
  },
};

export const cssVariablesResolver: CSSVariablesResolver = (t) => ({
  variables: {},
  light: { "--mantine-color-dimmed": "#495057", "--mantine-color-body": "#f8f9fa" },
  dark: { "--mantine-color-dimmed": t.colors.dark[1] },
});
