import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../src/ui/ErrorBoundary";
import { renderWithTheme } from "./render";

function Throws({ error }: { error: Error }): never {
  throw error;
}

// React reports every caught render error on the console; keep the output clean.
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("a failing page shows a card with a Reload button instead of a blank page", async () => {
  const user = userEvent.setup();
  const reload = vi.fn();
  renderWithTheme(
    <ErrorBoundary reload={reload}>
      <Throws error={new Error("boom")} />
    </ErrorBoundary>,
  );
  expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
  expect(reload).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Reload" }));
  expect(reload).toHaveBeenCalledOnce();
});

it("a page chunk that fails to load (after a deploy or a dropped connection) reloads once, then shows the card", () => {
  const reload = vi.fn();
  const chunk = () => new TypeError("Failed to fetch dynamically imported module: https://app.example/assets/TestPage-abc123.js");
  const first = renderWithTheme(
    <ErrorBoundary reload={reload}>
      <Throws error={chunk()} />
    </ErrorBoundary>,
  );
  expect(reload).toHaveBeenCalledOnce();
  first.unmount();

  // The reloaded page fails again: no second reload, the card instead.
  renderWithTheme(
    <ErrorBoundary reload={reload}>
      <Throws error={chunk()} />
    </ErrorBoundary>,
  );
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Reload" })).toBeVisible();
});

it("with storage blocked, a failed chunk shows the card and never reloads in a loop", () => {
  const reload = vi.fn();
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  renderWithTheme(
    <ErrorBoundary reload={reload}>
      <Throws error={new TypeError("Failed to fetch dynamically imported module: https://app.example/assets/x.js")} />
    </ErrorBoundary>,
  );
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
});

it("renders its children when nothing fails", () => {
  renderWithTheme(
    <ErrorBoundary reload={vi.fn()}>
      <p>Page</p>
    </ErrorBoundary>,
  );
  expect(screen.getByText("Page")).toBeVisible();
});
