import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { TakeView } from "../src/api";
import { renderWithTheme } from "./render";

// Records when the test page's chunk is loaded.
const loaded = vi.hoisted(() => ({ testPage: false }));
vi.mock("../src/pages/take/TestPage", () => {
  loaded.testPage = true;
  return { TestPage: () => null };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const take: TakeView = {
  opensAt: null,
  now: 0,
  workspaceName: "Acme",
  projectName: "Backend round",
  candidateName: "Ana Popescu",
  state: "available",
  welcome: "",
  privacyNotice: "",
  brandColor: "",
  logoUrl: null,
  timeFactor: 1,
  intro: {
    title: "Backend screening",
    description: "",
    totalTimeMinutes: 40,
    candidateFields: [],
    sections: [{ title: "Basics", questionCount: 5 }],
  },
  submittedAt: null,
  autoSubmitted: false,
  startedAt: null,
};

// Begin starts the timer on the server before the test page opens; its chunk is fetched while the candidate reads the
// intro, so a deploy or a dropped connection at that moment does not strand them.
it("the intro loads the test page's chunk before Begin", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(take), { headers: { "content-type": "application/json" } })));
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/a/tok123"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("heading", { name: "Backend screening" })).toBeVisible();
  await waitFor(() => expect(loaded.testPage).toBe(true));
});
