import { screen } from "@testing-library/react";
import { renderWithTheme } from "./render";
import { expect, it } from "vitest";
import { Hero } from "../src/pages/take/Hero";
import { PoweredBy } from "../src/ui/PoweredBy";

it("renders no logo element when logoUrl is null", () => {
  const { container } = renderWithTheme(<Hero company="Acme" logoUrl={null}><h1>Hi</h1></Hero>);
  const slot = container.querySelector(".brandmark")!;
  expect(slot.querySelector("img")).toBeNull();
  expect(slot.querySelector("svg")).toBeNull();
  expect(slot).toHaveTextContent("Acme");
});

it("renders the company logo when logoUrl is set", () => {
  const { container } = renderWithTheme(<Hero company="Acme" logoUrl="/api/logos/w1/abc"><h1>Hi</h1></Hero>);
  expect(container.querySelector(".brandmark img")).toHaveAttribute("src", "/api/logos/w1/abc");
});

it("PoweredBy links to vettora.app with the mark", () => {
  renderWithTheme(<PoweredBy />);
  const link = screen.getByRole("link", { name: /Vettora/ });
  expect(link).toHaveAttribute("href", "https://vettora.app");
  expect(link.parentElement).toHaveTextContent("Powered by");
  expect(link.querySelector("img")).toHaveAttribute("src", "/brand/vettora-icon.svg");
});
