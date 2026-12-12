import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { renderWithTheme } from "./render";

// The test page's chunk cannot be fetched, as after a deploy or on a dropped connection.
vi.mock("../src/pages/take/TestPage", () => {
  throw new TypeError("Failed to fetch dynamically imported module: https://app.example/assets/TestPage-abc123.js");
});

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("a route whose chunk fails to load shows a Reload card, not a blank page", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Already reloaded once this session, so the card shows instead of another reload.
  sessionStorage.setItem("vettora.chunkReload", "1");
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/a/tok123/test"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("heading", { name: "Something went wrong" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Reload" })).toBeVisible();
});
