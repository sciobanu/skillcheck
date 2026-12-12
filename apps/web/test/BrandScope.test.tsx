import { MantineProvider, useMantineTheme } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandScope } from "../src/theme/BrandScope";
import { cssVariablesResolver, theme, vettora } from "../src/theme/mantine";
import { brandTuple } from "../src/theme/palette";
import { renderWithTheme } from "./render";

function Probe() {
  const t = useMantineTheme();
  return <output data-testid="probe">{JSON.stringify({ brand: t.colors.brand, primary: t.primaryColor })}</output>;
}
const read = () => JSON.parse(screen.getByTestId("probe").textContent!) as { brand: string[]; primary: string };

describe("BrandScope", () => {
  it("makes the company colour the Mantine primary and keeps the legacy variables", () => {
    const { rerender } = renderWithTheme(<BrandScope brand="#0b57d0"><Probe /></BrandScope>);
    expect(read()).toEqual({ brand: brandTuple("#0b57d0"), primary: "brand" });
    expect(document.getElementById("brandcss")!.textContent).toContain("--hero1");
    const blue = document.getElementById("brandcss")!.textContent;

    rerender(<BrandScope brand={undefined}><Probe /></BrandScope>);
    expect(read().brand).toEqual(vettora);
    expect(document.getElementById("brandcss")!.textContent).not.toBe(blue);
  });

  describe("under the root provider", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      document.documentElement.removeAttribute("data-mantine-color-scheme");
      localStorage.clear();
    });

    const root = (scoped: boolean) => (
      <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto" env="test">
        {scoped ? <BrandScope brand="#0b57d0"><Probe /></BrandScope> : null}
      </MantineProvider>
    );

    it("keeps the colour scheme the root chose", () => {
      vi.stubGlobal("matchMedia", (q: string) => ({
        matches: q.includes("dark"), media: q, addEventListener: () => {}, removeEventListener: () => {},
        addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
      }));
      const { rerender } = render(root(false));
      rerender(root(true)); // a branded page mounts after the root, as on a route change
      expect(document.documentElement.getAttribute("data-mantine-color-scheme")).toBe("dark");
    });

    it("keeps the variables the root resolver defines", () => {
      render(root(true));
      const css = Array.from(document.querySelectorAll("style")).map((s) => s.textContent).join("\n");
      const dimmed = [...css.matchAll(/--mantine-color-dimmed:\s*([^;}]+)/g)].map((m) => m[1]);
      expect(dimmed).toContain("#495057");
      expect(dimmed.filter((v) => v !== "#495057" && v !== "#b8b8b8")).toEqual([]);
    });
  });
});
