import { MantineProvider, mergeThemeOverrides } from "@mantine/core";
import { useMemo, type ReactNode } from "react";
import { theme } from "./mantine";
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
  return <MantineProvider theme={scoped}>{children}</MantineProvider>;
}
