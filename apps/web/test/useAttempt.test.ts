import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttemptView } from "../src/api";
import { serverDriver, useAttempt, useStoredAnswers } from "../src/pages/take/useAttempt";

const NOW = Date.UTC(2026, 11, 9, 10, 0, 0);
const MIN = 60_000;
const STARTED = NOW - 5 * MIN;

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
  startedAt: STARTED,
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
    expect.objectContaining({ attempt: STARTED, sectionIndex: 0, answers: { q1: ["7"] } }),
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
    JSON.stringify([{ attempt: STARTED, sectionIndex: 0, answers: { q2: ["2", "4"] }, times: {}, numbers: { q2: 2 } }]),
  );
  online = false;
  const calls = server(() => attempt({ answers: { q1: ["4"], q2: ["1"] } }));
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  expect(result.current.answers).toEqual({ q1: ["4"], q2: ["2", "4"] });
  expect(saves(calls)).toHaveLength(0);
  expect(result.current.offline).toBe(true);
});

it("sends answers restored after a reload with offline true", async () => {
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([{ attempt: STARTED, sectionIndex: 0, answers: { q1: ["7"] }, times: {}, numbers: { q1: 1 } }]),
  );
  const calls = server(() => attempt());
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(saves(calls)).toHaveLength(1));
  expect(saves(calls)[0]!.body).toMatchObject({ sectionIndex: 0, offline: true, answers: { q1: ["7"] } });
  await waitFor(() => expect(result.current.offline).toBe(false));
});

it("answers left on the device by another attempt are neither shown nor sent", async () => {
  // A retake on the same link: the earlier attempt's answers are still on the device.
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([
      { attempt: STARTED - 3 * 86_400_000, sectionIndex: 0, answers: { q1: ["7"] }, times: {}, numbers: { q1: 1 } },
      { sectionIndex: 0, answers: { q2: ["2"] }, times: {}, numbers: { q2: 2 } },
    ]),
  );
  const calls = server(() => attempt());
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());
  await act(() => vi.advanceTimersByTimeAsync(6000));

  expect(result.current.answers).toEqual({});
  expect(saves(calls)).toHaveLength(0);
  expect(localStorage.getItem("vettora-answers:tok123")).toBeNull();
});

it("a response older than the view already shown is ignored", async () => {
  // A save answered slowly from before the section ended must not bring the ended section back.
  const s2 = { ...attempt().section!, index: 1, id: "s2", title: "Code" };
  let release: (() => void) | null = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/answers")) {
        const old = attempt({ serverNow: Date.now(), answers: { q1: ["7"] } });
        return new Promise<Response>((res) => {
          release = () => res(json({ accepted: ["q1"], rejected: [], view: old }));
        });
      }
      if (init?.method && init.method !== "GET") return new Response(null, { status: 204 });
      return json(
        Date.now() < NOW + 10 * MIN
          ? attempt()
          : attempt({ sectionIndex: 1, section: s2, deadlines: { section: NOW + 40 * MIN, total: NOW + 40 * MIN } }),
      );
    }),
  );
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  act(() => result.current.answer("q1", ["7"]));
  await waitFor(() => expect(release).not.toBeNull());
  await act(() => vi.advanceTimersByTimeAsync(10 * MIN + 1000));
  await waitFor(() => expect(result.current.view!.sectionIndex).toBe(1));

  await act(async () => release!());
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(result.current.view!.sectionIndex).toBe(1);
});

it("drops malformed entries found on the device", async () => {
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([
      { attempt: STARTED, sectionIndex: 0, answers: { q1: "7" }, times: {}, numbers: {} },
      { sectionIndex: "x" },
      null,
      { attempt: STARTED, sectionIndex: 0, answers: { q2: ["2"] }, times: { q2: 100 }, numbers: { q2: 2 } },
    ]),
  );
  const calls = server(() => attempt());
  renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(saves(calls)).toHaveLength(1));
  expect((saves(calls)[0]!.body as { answers: unknown }).answers).toEqual({ q2: ["2"] });
});

it("keeps saving after a save that throws", async () => {
  let odd = true;
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (method === "PUT") {
        if (odd) {
          odd = false;
          return json({}); // not a save result: handling it throws
        }
        return json({ accepted: Object.keys(body.answers), rejected: [], view: attempt({ answers: body.answers }) });
      }
      return json(attempt());
    }),
  );
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  act(() => result.current.answer("q1", ["7"]));
  await waitFor(() => expect(result.current.offline).toBe(true));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await waitFor(() => expect(saves(calls)).toHaveLength(2));
  expect((saves(calls)[1]!.body as { answers: unknown }).answers).toEqual({ q1: ["7"] });

  act(() => result.current.answer("q2", ["2"]));
  await waitFor(() => expect(saves(calls)).toHaveLength(3));
  expect((saves(calls)[2]!.body as { answers: unknown }).answers).toEqual({ q2: ["2"] });
  await waitFor(() => expect(result.current.offline).toBe(false));
});

/** A server whose flag and save responses are released by the test, to reorder them. */
function heldServer() {
  const held: { flag: (() => void)[]; save: (() => void)[] } = { flag: [], save: [] };
  let flags: string[] = [];
  let answers: Record<string, string[]> = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (url.endsWith("/flags")) {
        // Processed now, answered when released.
        flags = body.flagged ? [...flags, body.questionId] : flags.filter((f) => f !== body.questionId);
        const snapshot = attempt({ flags: [...flags], answers: { ...answers } });
        return new Promise<Response>((res) => held.flag.push(() => res(json(snapshot))));
      }
      if (url.endsWith("/answers")) {
        answers = { ...answers, ...body.answers };
        const snapshot = attempt({ flags: [...flags], answers: { ...answers } });
        return new Promise<Response>((res) =>
          held.save.push(() => res(json({ accepted: Object.keys(body.answers), rejected: [], view: snapshot }))),
        );
      }
      return json(attempt());
    }),
  );
  return held;
}

it("a late flag response does not undo a saved answer", async () => {
  const held = heldServer();
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  act(() => result.current.toggleFlag("q2")); // reaches the server first, without the answer
  act(() => result.current.answer("q1", ["7"]));
  await waitFor(() => expect(held.save).toHaveLength(1));
  await act(async () => held.save[0]!());
  await waitFor(() => expect(held.flag).toHaveLength(1));
  await act(async () => held.flag[0]!());

  expect(result.current.answers.q1).toEqual(["7"]);
  expect(result.current.flags).toEqual(["q2"]);
});

it("a save response does not undo a flag still on its way", async () => {
  const held = heldServer();
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  act(() => result.current.answer("q1", ["7"])); // reaches the server first, without the flag
  await waitFor(() => expect(held.save).toHaveLength(1));
  act(() => result.current.toggleFlag("q2"));
  await act(async () => held.save[0]!());
  expect(result.current.flags).toEqual(["q2"]);

  await waitFor(() => expect(held.flag).toHaveLength(1));
  await act(async () => held.flag[0]!());
  expect(result.current.flags).toEqual(["q2"]);
  expect(result.current.answers.q1).toEqual(["7"]);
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

it("a second late notice adds its questions", async () => {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (method === "PUT") return json({ accepted: [], rejected: Object.keys(body.answers), view: attempt() });
      return json(attempt());
    }),
  );
  const { result } = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(result.current.view).not.toBeNull());

  act(() => result.current.answer("q2", ["2"]));
  await waitFor(() => expect(result.current.late).toBe("1 answer arrived after the time limit and did not count: question 2."));
  act(() => result.current.answer("q1", ["7"]));
  await waitFor(() =>
    expect(result.current.late).toBe("2 answers arrived after the time limit and did not count: questions 1, 2."),
  );
  act(() => result.current.answer("q1", ["4"]));
  await waitFor(() => expect(saves(calls)).toHaveLength(3));
  expect(result.current.late).toBe("2 answers arrived after the time limit and did not count: questions 1, 2.");
});

it("reads the device queue once", async () => {
  const store = () =>
    localStorage.setItem(
      "vettora-answers:tok123",
      JSON.stringify([{ attempt: STARTED, sectionIndex: 0, answers: { q2: ["2"] }, times: {}, numbers: { q2: 2 } }]),
    );
  const calls = server(() => attempt());
  const getItem = vi.spyOn(Storage.prototype, "getItem");
  const reads = () => getItem.mock.calls.filter(([k]) => k === "vettora-answers:tok123").length;

  store();
  const a = renderHook(() => useAttempt(serverDriver("tok123"), () => {}));
  await waitFor(() => expect(saves(calls)).toHaveLength(1));
  act(() => a.result.current.answer("q1", ["7"]));
  a.rerender();
  a.rerender();
  await waitFor(() => expect(saves(calls)).toHaveLength(2));
  expect(reads()).toBe(1);
  a.unmount();

  getItem.mockClear();
  store();
  const b = renderHook(() => useStoredAnswers(serverDriver("tok123"), STARTED));
  b.rerender();
  b.rerender();
  await waitFor(() => expect(saves(calls)).toHaveLength(3));
  b.rerender();
  expect(reads()).toBe(1);
});

const storeOne = () =>
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([{ attempt: STARTED, sectionIndex: 0, answers: { q2: ["2"] }, times: {}, numbers: { q2: 2 } }]),
  );

it("the thank-you sender stops retrying once nothing is left", async () => {
  storeOne();
  const calls = server(() => attempt());
  const setI = vi.spyOn(globalThis, "setInterval");
  const clearI = vi.spyOn(globalThis, "clearInterval");
  renderHook(() => useStoredAnswers(serverDriver("tok123"), STARTED));
  await waitFor(() => expect(localStorage.getItem("vettora-answers:tok123")).toBeNull());
  expect(saves(calls)).toHaveLength(1);
  const retry = setI.mock.results[0]?.value;
  expect(retry).toBeDefined();
  await waitFor(() => expect(clearI).toHaveBeenCalledWith(retry));
});

it("the thank-you sender keeps working after an unexpected error", async () => {
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([
      { attempt: STARTED, sectionIndex: 0, answers: { q2: ["2"] }, times: {}, numbers: { q2: 2 } },
      { attempt: STARTED, sectionIndex: 1, answers: { q4: ["B"] }, times: {}, numbers: { q4: 1 } },
    ]),
  );
  const calls = server(() => attempt());
  const driver = serverDriver("tok123");
  let reads = 0;
  const odd = {
    ...driver,
    get queueKey() {
      // The third read is the one after the first save: it fails once.
      if (++reads === 3) throw new Error("odd");
      return driver.queueKey;
    },
  };
  renderHook(() => useStoredAnswers(odd, STARTED));
  await waitFor(() => expect(saves(calls)).toHaveLength(1));
  act(() => window.dispatchEvent(new Event("online")));
  await waitFor(() => expect(saves(calls)).toHaveLength(2));
});
