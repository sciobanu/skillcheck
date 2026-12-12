import { MantineProvider, mergeThemeOverrides } from "@mantine/core";
import { useMemo, type ReactNode } from "react";
import { cssVariablesResolver, theme } from "./mantine";
import { brandTuple, readableShade, useBrand } from "./palette";

/** Makes the company colour the Mantine primary (and the legacy brand variables) for everything inside. */
export function BrandScope({ brand, children }: { brand: string | undefined; children: ReactNode }) {
  useBrand(brand);
  const scoped = useMemo(() => {
    const t = brandTuple(brand ?? "");
    return mergeThemeOverrides(theme, {
      colors: { brand: t },
      primaryShade: { light: readableShade(t) as 6 | 7 | 8 | 9, dark: 4 },
    });
  }, [brand]);
  // Same scheme handling and variables as the root provider: a nested one would otherwise reset them (its default is "light").
  return (
    <MantineProvider theme={scoped} defaultColorScheme="auto" cssVariablesResolver={cssVariablesResolver}>
      {children}
    </MantineProvider>
  );
}
