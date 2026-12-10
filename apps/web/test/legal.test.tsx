import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import { DataProcessingAgreement } from "../src/legal/DataProcessingAgreement";
import { PrivacyPolicy } from "../src/legal/PrivacyPolicy";
import { regionLabel } from "../src/legal/region";
import { SubProcessors } from "../src/legal/SubProcessors";
import { TermsOfService } from "../src/legal/TermsOfService";

const WARNING = "Placeholder. This text has not been reviewed by a lawyer and is not in force yet.";

it.each([
  ["privacy policy", <PrivacyPolicy />],
  ["terms of service", <TermsOfService />],
  ["data-processing agreement", <DataProcessingAgreement />],
  ["sub-processors", <SubProcessors />],
])("every legal page starts with the placeholder warning (%s)", (_name, page) => {
  const { container } = render(page);

  expect(container.querySelector("main")?.firstElementChild).toHaveTextContent(WARNING);
});

it("on the public site a legal page links back to the home page", () => {
  render(<TermsOfService />);

  expect(screen.getByRole("banner")).toContainElement(screen.getByRole("link", { name: "Vettora" }));
  expect(screen.getByRole("link", { name: "Vettora" })).toHaveAttribute("href", "/");
});

it("in the app a legal page links back to the app", () => {
  vi.stubGlobal("fetch", vi.fn());
  render(
    <MemoryRouter initialEntries={["/legal/terms"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <App />
    </MemoryRouter>,
  );

  expect(screen.getByRole("link", { name: "Vettora" })).toHaveAttribute("href", "/app");
  vi.unstubAllGlobals();
});

it("the privacy policy names the storage region", () => {
  render(<PrivacyPolicy />);

  expect(screen.getByText(/Belgium \(Google Cloud europe-west1\), in the European Union/)).toBeVisible();
  expect(screen.getByText(/between 1 and 24 months/)).toBeVisible();
  expect(screen.getByText(/Backups are kept for up to 30 days/)).toBeVisible();
});

it.each([
  ["europe-west3", "Frankfurt, Germany (Google Cloud europe-west3), in the European Union"],
  ["europe-west4", "the Netherlands (Google Cloud europe-west4), in the European Union"],
  ["europe-north1", "Finland (Google Cloud europe-north1), in the European Union"],
  ["europe-west9", "Paris, France (Google Cloud europe-west9), in the European Union"],
])("%s is named as an EU region", (region, label) => {
  expect(regionLabel(region)).toBe(label);
});

it("an unknown region is named as it is", () => {
  expect(regionLabel("us-central1")).toBe("Google Cloud region us-central1");
});

it("/legal/dpa renders the agreement in the app", () => {
  vi.stubGlobal("fetch", vi.fn());
  render(
    <MemoryRouter initialEntries={["/legal/dpa"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <App />
    </MemoryRouter>,
  );

  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Data-processing agreement");
  expect(screen.getByRole("link", { name: "listed sub-processors" })).toHaveAttribute("href", "/legal/subprocessors");
  vi.unstubAllGlobals();
});
