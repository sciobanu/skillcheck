import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttemptView } from "../src/api";
import { serverDriver, useAttempt } from "../src/pages/take/useAttempt";

const NOW = Date.UTC(2026, 11, 9, 10, 0, 0);
const MIN = 60_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const attempt = (over: Partial<AttemptView> = {}): AttemptView => ({
  status: "in_progress",
  serverNow: Date.now(),
  sectionIndex: 0,
  section: {
    index: 0,
    count: 2,
    id: "s1",
    title: "Basics",
    timeLimitMinutes: 10,
    questions: [
      { id: "q1", title: "Which is a prime?", type: "RADIO", options: ["4", "6", "7"] },
      { id: "q2", title: "Pick the even numbers.", type: "CHECKBOX", options: ["1", "2", "4"] },
    ],
  },
  deadlines: { section: Date.now() + 10 * MIN, total: Date.now() + 40 * MIN },
  answers: {},
  flags: [],
  submittedAt: null,
  autoSubmitted: false,
  ...over,
});

let online = true;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Call = { method: string; url: string; body: unknown };
function server(view: () => AttemptView) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (method === "PUT" && url.endsWith("/answers")) {
        const b = body as { answers: Record<string, string[]> };
        return json({ accepted: Object.keys(b.answers), rejected: [], view: view() });
      }
      return json(view());
    }),
  );
  return calls;
}
const saves = (calls: Call[]) => calls.filter((c) => c.method === "PUT" && c.url.endsWith("/answers"));

it("queues answers while offline and sends them with offline true", async () => {
  const calls = server(() => attempt());
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  online = false;
  act(() => window.dispatchEvent(new Event("offline")));
  act(() => result.current.answer("q1", ["7"]));

  expect(result.current.answers.q1).toEqual(["7"]);
  expect(result.current.offline).toBe(true);
  expect(saves(calls)).toHaveLength(0);
  expect(JSON.parse(localStorage.getItem("vettora-answers:tok123") ?? "[]")).toEqual([
    expect.objectContaining({ sectionIndex: 0, answers: { q1: ["7"] } }),
  ]);

  online = true;
  act(() => window.dispatchEvent(new Event("online")));
  await waitFor(() => expect(saves(calls)).toHaveLength(1));
  expect(saves(calls)[0]!.body).toMatchObject({ sectionIndex: 0, offline: true, answers: { q1: ["7"] } });
  await waitFor(() => expect(result.current.offline).toBe(false));
  expect(localStorage.getItem("vettora-answers:tok123")).toBeNull();
});

it("retries a failed save every 5 seconds", async () => {
  let down = true;
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (method === "PUT") {
        if (down) throw new TypeError("network");
        return json({ accepted: ["q1"], rejected: [], view: attempt({ answers: { q1: ["7"] } }) });
      }
      return json(attempt());
    }),
  );
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  act(() => result.current.answer("q1", ["7"]));
  await waitFor(() => expect(result.current.offline).toBe(true));
  expect(saves(calls)[0]!.body).toMatchObject({ offline: false });

  down = false;
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await waitFor(() => expect(result.current.offline).toBe(false));
  expect(saves(calls).at(-1)!.body).toMatchObject({ offline: true, answers: { q1: ["7"] } });
});

it("merges the local queue over the server view on reload", async () => {
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([{ sectionIndex: 0, answers: { q2: ["2", "4"] }, times: {}, numbers: { q2: 2 } }]),
  );
  online = false;
  const calls = server(() => attempt({ answers: { q1: ["4"], q2: ["1"] } }));
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  expect(result.current.answers).toEqual({ q1: ["4"], q2: ["2", "4"] });
  expect(saves(calls)).toHaveLength(0);
  expect(result.current.offline).toBe(true);
});

it("computes time left with the server offset", async () => {
  // The server's clock is 3 minutes ahead of this device.
  server(() =>
    attempt({
      serverNow: NOW + 3 * MIN,
      deadlines: { section: NOW + 3 * MIN + 10 * MIN, total: NOW + 3 * MIN + 40 * MIN },
    }),
  );
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.left).not.toBeNull());

  expect(result.current.left!.total).toBeGreaterThan(40 * MIN - 2000);
  expect(result.current.left!.total).toBeLessThanOrEqual(40 * MIN);
  expect(result.current.left!.section).toBeGreaterThan(10 * MIN - 2000);

  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(result.current.left!.total).toBeGreaterThan(39 * MIN - 2000);
  expect(result.current.left!.total).toBeLessThanOrEqual(39 * MIN);
});

it("sends the time spent per question since the last save", async () => {
  const calls = server(() => attempt());
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  act(() => result.current.focus("q1"));
  await act(() => vi.advanceTimersByTimeAsync(4000));
  act(() => result.current.focus("q2"));
  await act(() => vi.advanceTimersByTimeAsync(2000));
  act(() => result.current.answer("q2", ["2"]));
  await waitFor(() => expect(saves(calls)).toHaveLength(1));

  const times = (saves(calls)[0]!.body as { times: Record<string, number> }).times;
  expect(times.q1).toBeGreaterThanOrEqual(4000);
  expect(times.q1).toBeLessThan(5000);
  expect(times.q2).toBeGreaterThanOrEqual(2000);
  expect(times.q2).toBeLessThan(3000);
});
