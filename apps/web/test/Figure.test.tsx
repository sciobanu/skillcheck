import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { Figure, ticks } from "../src/ui/Figure";
import { viewBoxSize } from "../src/ui/svgDataUrl";

it("shows a drawing as an image with its alt text, never as inline SVG", () => {
  const { container } = render(
    <Figure figure={{ type: "svg", alt: "Three stops on a road", svg: '<svg viewBox="0 0 10 10"><text x="1" y="5">A</text></svg>' }} />,
  );
  const img = screen.getByRole("img", { name: "Three stops on a road" });
  const src = decodeURIComponent(img.getAttribute("src")!.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
  expect(src).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text x="1" y="5">A</text></svg>');
  expect(container.querySelector("figure svg")).toBeNull();
});

it("keeps an xmlns the drawing already has", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
  render(<Figure figure={{ type: "svg", alt: "x", svg }} />);
  expect(decodeURIComponent(screen.getByRole("img").getAttribute("src")!)).toContain(svg);
});

const bar = {
  type: "chart" as const,
  chart: "bar" as const,
  title: "Trips per day",
  unit: "trips",
  labels: ["Mon", "Tue"],
  series: [
    { name: "Booked", values: [42, 38] },
    { name: "Completed", values: [40, 37.5] },
  ],
};

it("draws a bar chart with its title, a legend for two series, the values on the bars and a table for screen readers", () => {
  const { container } = render(<Figure figure={bar} />);
  expect(container.querySelector("figcaption")).toHaveTextContent("Trips per day (trips)");
  expect([...container.querySelectorAll(".fig-legend li")].map((l) => l.textContent)).toEqual(["Booked", "Completed"]);
  expect(container.querySelectorAll(".fig-plot path")).toHaveLength(4);
  expect([...container.querySelectorAll(".fig-val")].map((t) => t.textContent)).toEqual(["42", "38", "40", "37.5"]);
  const table = screen.getByRole("table", { name: "Trips per day" });
  expect(within(table).getByRole("row", { name: "Tue 38 trips 37.5 trips" })).toBeInTheDocument();
});

it("has no legend for a single series, and draws a line chart with a dot per point", () => {
  const { container } = render(
    <Figure figure={{ ...bar, chart: "line", series: [{ name: "Delay", values: [3, -2] }] }} />,
  );
  expect(container.querySelector(".fig-legend")).toBeNull();
  expect(container.querySelectorAll(".fig-plot circle")).toHaveLength(2);
  expect(container.querySelector(".fig-val")).toBeNull();
});

it("names each pie slice with its value and share", () => {
  const { container } = render(
    <Figure figure={{ type: "chart", chart: "pie", title: "Trips by type", labels: ["Wheelchair", "Ambulatory"], series: [{ name: "Trips", values: [25, 75] }] }} />,
  );
  expect([...container.querySelectorAll(".fig-lg")].map((t) => t.textContent)).toEqual([
    "Wheelchair: 25 (25%)",
    "Ambulatory: 75 (75%)",
  ]);
  expect(container.querySelectorAll(".fig-slice")).toHaveLength(2);
});

it("puts axis ticks on a 1, 2 or 5 step through zero", () => {
  expect(ticks(37, 51)).toEqual([0, 20, 40, 60]);
  expect(ticks(-3, 7)).toEqual([-4, -2, 0, 2, 4, 6, 8]);
  expect(ticks(0, 0)).toEqual([0, 1]);
  expect(ticks(0.2, 0.9)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
});

it("reads a drawing's size from its viewBox", () => {
  expect(viewBoxSize('<svg viewBox="0 0 400 220">')).toEqual({ width: 400, height: 220 });
  expect(viewBoxSize("<svg viewBox='-10,-5, 300.5 150'>")).toEqual({ width: 300.5, height: 150 });
  expect(viewBoxSize("<svg width='10'>")).toBeNull();
  expect(viewBoxSize('<svg viewBox="0 0 0 10">')).toBeNull();
});

it("draws a few axis ticks even for extreme numbers", () => {
  for (const [lo, hi] of [[0, 1.7e308], [-1.7e308, 0], [1e-300, 2e-300], [-5, 1e15]] as const) {
    const t = ticks(lo, hi);
    expect(t.length).toBeGreaterThan(1);
    expect(t.length).toBeLessThan(15);
    expect(t.every(Number.isFinite)).toBe(true);
  }
});
