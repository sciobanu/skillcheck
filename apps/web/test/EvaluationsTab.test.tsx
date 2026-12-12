import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, within } from "@testing-library/react";
import { chooseOption, renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { EvaluationsView } from "../src/api";
import { EvaluationsTab } from "../src/pages/evaluations/EvaluationsTab";
import { row, view } from "./evaluationsFixtures";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}

function setup(data: EvaluationsView = view(), hasFile = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/projects/p1/evaluations" ? json(data) : json({ error: "unexpected " + url }, 500),
    ),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/projects/p1"]}>
        <Routes>
          <Route path="/app/projects/:projectId" element={<EvaluationsTab projectId="p1" hasFile={hasFile} />} />
          <Route path="*" element={null} />
        </Routes>
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** An element's text (icons are SVGs and add none). */
const text = (el: Element) => el.textContent ?? "";
const bodyRows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);
const names = () => bodyRows().map((r) => within(r).getAllByRole("cell")[0]!.textContent);

it("shows the empty states", async () => {
  setup(view(), false);
  expect(screen.getByText("Upload the assessment first")).toBeVisible();
  cleanup();
  setup({ ...view(), rows: [] });
  expect(await screen.findByText("No candidates invited yet")).toBeVisible();
  expect(screen.getByText("Invite candidates from the Candidates page.")).toBeVisible();
});

it("shows the tiles and one row per candidate", async () => {
  setup();
  await screen.findByRole("table");
  const tiles = screen.getAllByTestId("stat").map(text);
  expect(tiles).toEqual([
    "Submitted2/ 4",
    "Average score60%",
    "Average time spent8:00limit 8:00",
    "Meet thresholds1/ 2",
    "Decided1/ 2",
  ]);
  expect(names()).toEqual([
    "Bogdan Ionescubogdan@example.test",
    "Ana Popana@example.test",
    "Carla Dinucarla@example.test",
    "Dan Radudan@example.test",
  ]);
  const [bogdan, ana, carla, dan] = bodyRows().map(text) as [string, string, string, string];
  expect(ana).toMatch(/^Ana Popana@example\.testSubmitted8 \/ 10 80%Meets thresholdsAdvance6:002× left.+$/);
  expect(within(bodyRows()[1]!).getByTitle(/^left the page/)).toHaveAttribute("title", "left the page 2 times (0:45 away), pasted 1 time");
  expect(bogdan).toContain("Below thresholds");
  expect(bogdan).toContain("10:00 time out +25% time");
  expect(carla).toBe("Carla Dinucarla@example.testIn progress");
  expect(dan).toBe("Dan Radudan@example.testNot started");
});

it("search and the three filters narrow the rows", async () => {
  const user = userEvent.setup();
  setup();
  await screen.findByRole("table");
  await user.type(screen.getByRole("searchbox", { name: "Search candidates" }), "BOGDAN@");
  expect(names()).toEqual(["Bogdan Ionescubogdan@example.test"]);
  await user.clear(screen.getByRole("searchbox", { name: "Search candidates" }));
  await user.type(screen.getByRole("searchbox", { name: "Search candidates" }), "carla");
  expect(names()).toEqual(["Carla Dinucarla@example.test"]);
  await user.clear(screen.getByRole("searchbox", { name: "Search candidates" }));

  await chooseOption(user, screen.getByRole("combobox", { name: "Status" }), "Not started");
  expect(names()).toEqual(["Dan Radudan@example.test"]);
  await chooseOption(user, screen.getByRole("combobox", { name: "Status" }), "Any status");

  await chooseOption(user, screen.getByRole("combobox", { name: "Result" }), "Meets thresholds");
  expect(names()).toEqual(["Ana Popana@example.test"]);
  await chooseOption(user, screen.getByRole("combobox", { name: "Result" }), "Any result");

  await chooseOption(user, screen.getByRole("combobox", { name: "Decision" }), "Not decided");
  expect(names()).toEqual(["Bogdan Ionescubogdan@example.test"]);
  await chooseOption(user, screen.getByRole("combobox", { name: "Decision" }), "Hold");
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText("No candidates match")).toBeVisible();
});

it("sorting by score toggles the direction", async () => {
  const user = userEvent.setup();
  setup();
  await screen.findByRole("table");
  await user.click(screen.getByRole("button", { name: "Score" }));
  expect(screen.getByRole("columnheader", { name: "Score" })).toHaveAttribute("aria-sort", "descending");
  expect(names().slice(0, 2)).toEqual(["Ana Popana@example.test", "Bogdan Ionescubogdan@example.test"]);
  await user.click(screen.getByRole("button", { name: "Score" }));
  expect(screen.getByRole("columnheader", { name: "Score" })).toHaveAttribute("aria-sort", "ascending");
  expect(names().slice(2)).toEqual(["Bogdan Ionescubogdan@example.test", "Ana Popana@example.test"]);
  await user.click(screen.getByRole("button", { name: "Candidate" }));
  expect(screen.getByRole("columnheader", { name: "Candidate" })).toHaveAttribute("aria-sort", "ascending");
  expect(names()[0]).toBe("Ana Popana@example.test");
});

it("a submitted row opens the detail", async () => {
  const user = userEvent.setup();
  setup();
  await screen.findByRole("table");
  const [bogdan, ana, carla] = bodyRows() as [HTMLElement, HTMLElement, HTMLElement];
  await user.click(carla);
  expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p1");
  await user.click(ana);
  expect(screen.getByTestId("location")).toHaveTextContent("/app/evaluations/a-i1");
  expect(bogdan).toHaveAttribute("tabindex", "0");
  expect(carla).not.toHaveAttribute("tabindex");
  expect(bogdan).toHaveAttribute("data-clickable");
  expect(ana).toHaveAttribute("data-clickable");
  expect(carla).not.toHaveAttribute("data-clickable");
});

it("the table sits in a bordered card and has no hover highlight of its own", async () => {
  setup();
  const table = await screen.findByRole("table");
  expect(table.closest("[data-with-border]")).not.toBeNull();
  // Mantine's highlight would light up the rows that do nothing; clickable rows carry their own.
  for (const r of bodyRows()) expect(r).not.toHaveAttribute("data-hover");
});

it("enter on a submitted row opens the detail", async () => {
  const user = userEvent.setup();
  setup();
  await screen.findByRole("table");
  bodyRows()[0]!.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByTestId("location")).toHaveTextContent("/app/evaluations/a-i2");
});

it("download csv is offered only with a submitted row", async () => {
  const user = userEvent.setup();
  const created: Blob[] = [];
  URL.createObjectURL = (b: Blob) => (created.push(b), "blob:x");
  URL.revokeObjectURL = () => {};
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toMatch(/^backend-round-evaluations-\d{4}-\d{2}-\d{2}\.csv$/);
  });
  setup();
  await user.click(await screen.findByRole("button", { name: "Download CSV" }));
  expect(click).toHaveBeenCalledOnce();
  const bytes = await new Promise<Uint8Array>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.readAsArrayBuffer(created[0]!);
  });
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(new TextDecoder().decode(bytes.slice(3)).split("\n")[0]).toMatch(/^Candidate,Email,Status/);
  click.mockRestore();
  cleanup();

  setup({ ...view(), rows: [row({ invitationId: "i9", name: "Eva Stan", email: "eva@example.test" })] });
  await screen.findByRole("table");
  expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
});
