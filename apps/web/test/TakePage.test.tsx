import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { TakeView } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function open(res: Response) {
  const fetchMock = vi.fn(async () => res);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/a/tok123"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const view = (state: TakeView["state"]): TakeView => ({
  workspaceName: "Acme",
  projectName: "Backend round",
  candidateName: "Ana Popescu",
  state,
  welcome: "",
  privacyNotice: "",
  timeFactor: 1,
  intro: null,
  submittedAt: null,
  autoSubmitted: false,
});

it("greets the candidate when the assessment is available", async () => {
  const fetchMock = open(json(view("available")));
  expect(await screen.findByRole("heading", { name: "Backend round" })).toBeVisible();
  expect(screen.getByText("Acme")).toBeVisible();
  expect(screen.getByText("Hello Ana Popescu. Your assessment is ready, and you'll be able to start it from this page soon.")).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith("/api/take/tok123", expect.anything());
});

it("says the link has expired", async () => {
  open(json(view("expired")));
  expect(await screen.findByText("This link has expired. Ask Acme for a new one.")).toBeVisible();
});

it("says the assessment is closed", async () => {
  open(json(view("closed")));
  expect(await screen.findByText("This assessment is closed.")).toBeVisible();
});

it("says the assessment is unavailable", async () => {
  open(json(view("unavailable")));
  expect(await screen.findByText("This assessment isn't available right now. The hiring team has been told.")).toBeVisible();
});

it("shows the API's message for an unknown link", async () => {
  open(json({ error: "This link is not valid." }, 404));
  expect(await screen.findByRole("alert")).toHaveTextContent("This link is not valid.");
});
