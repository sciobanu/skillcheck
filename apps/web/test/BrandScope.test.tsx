import { useMantineTheme } from "@mantine/core";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BrandScope } from "../src/theme/BrandScope";
import { vettora } from "../src/theme/mantine";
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
});
