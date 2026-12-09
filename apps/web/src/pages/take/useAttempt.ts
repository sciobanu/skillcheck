import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  getAttempt,
  nextSection,
  saveAnswers,
  sendEvents,
  setFlag,
  submitAttempt,
  type ActivityEvent,
  type AttemptView,
  type SaveAnswersResult,
} from "../../api";

export type SaveBody = {
  sectionIndex: number;
  offline: boolean;
  answers: Record<string, string[]>;
  times?: Record<string, number>;
};

/** Where the test page reads and writes its attempt: the server for candidates, memory for the admin preview. */
export type AttemptDriver = {
  load(): Promise<AttemptView>;
  save(body: SaveBody): Promise<SaveAnswersResult>;
  flag(body: { questionId: string; flagged: boolean }): Promise<AttemptView>;
  events(events: ActivityEvent[]): Promise<void>;
  next(sectionIndex: number): Promise<AttemptView>;
  submit(sectionIndex: number): Promise<AttemptView>;
  /** `localStorage` key for answers not yet saved; without one nothing is kept on the device. */
  queueKey?: string;
};

export const serverDriver = (token: string): AttemptDriver => ({
  load: () => getAttempt(token),
  save: (b) => saveAnswers(token, b),
  flag: (b) => setFlag(token, b),
  events: (e) => sendEvents(token, e),
  next: (i) => nextSection(token, i),
  submit: (i) => submitAttempt(token, i),
  queueKey: `vettora-answers:${token}`,
});

/** Answers of one section waiting to be saved, with the time spent and the question numbers the candidate saw. */
type Entry = {
  sectionIndex: number;
  answers: Record<string, string[]>;
  times: Record<string, number>;
  numbers: Record<string, number>;
};

const MAX_QUESTION_MS = 3_600_000;
const RETRY_MS = 5000;
const TICK_MS = 500;

/** Adds `e` to the queue; its answers replace older ones of the same section, times add up. */
function merge(queue: Entry[], e: Entry): Entry[] {
  const old = queue.find((x) => x.sectionIndex === e.sectionIndex);
  if (!old) return [...queue, e];
  const times = { ...old.times };
  for (const [id, ms] of Object.entries(e.times)) times[id] = Math.min(MAX_QUESTION_MS, (times[id] ?? 0) + ms);
  const merged: Entry = {
    sectionIndex: e.sectionIndex,
    answers: { ...old.answers, ...e.answers },
    times,
    numbers: { ...old.numbers, ...e.numbers },
  };
  return queue.map((x) => (x === old ? merged : x));
}
const mergeAll = (base: Entry[], newer: Entry[]) => newer.reduce(merge, base);

function readQueue(key?: string): Entry[] {
  if (!key) return [];
  try {
    const q: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(q) ? (q as Entry[]) : [];
  } catch {
    return [];
  }
}
function writeQueue(key: string | undefined, q: Entry[]) {
  if (!key) return;
  try {
    if (q.length) localStorage.setItem(key, JSON.stringify(q));
    else localStorage.removeItem(key);
  } catch {
    // Storage full or blocked: the answers still live in memory until they are saved.
  }
}

export function lateNotice(numbers: number[]): string {
  const n = numbers.length;
  return n === 1
    ? `1 answer arrived after the time limit and did not count: question ${numbers[0]}.`
    : `${n} answers arrived after the time limit and did not count: questions ${numbers.join(", ")}.`;
}

/**
 * The candidate's attempt: the server view, the answers (saved at once, queued on the device while they can't be),
 * flags, time left with the server's clock offset, warnings, and the next/submit steps.
 * `notify` shows a short message (the page's toast).
 */
export function useAttempt(driver: AttemptDriver, notify: (message: string) => void) {
  const [view, setView] = useState<AttemptView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [flags, setFlags] = useState<string[]>([]);
  const [offline, setOffline] = useState(false);
  const [late, setLate] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const io = useRef({ driver, notify });
  io.current = { driver, notify };
  const r = useRef({
    view: null as AttemptView | null,
    offset: 0,
    queue: readQueue(driver.queueKey),
    inflight: [] as Entry[],
    chain: Promise.resolve(),
    offline: false,
    active: null as string | null,
    since: Date.now(),
    times: {} as Record<string, number>,
    reloading: false,
    reloadedFor: null as number | null,
    retryAt: 0,
    warned: new Set<string>(),
  });

  const serverNow = useCallback(() => Date.now() + r.current.offset, []);

  const persist = () => writeQueue(io.current.driver.queueKey, mergeAll(r.current.inflight, r.current.queue));
  const markOffline = (off: boolean) => {
    r.current.offline = off;
    setOffline(off);
  };

  /** Takes a view from the server; `timed` views may have moved on because time ran out. */
  const apply = useCallback((v: AttemptView, timed: boolean) => {
    const s = r.current;
    const prev = s.view;
    s.offset = v.serverNow - Date.now();
    s.view = v;
    if (timed && prev?.status === "in_progress") {
      if (v.status === "submitted") io.current.notify("Time is up. Your answers were submitted.");
      else if (v.sectionIndex > prev.sectionIndex) io.current.notify("Time for that section ended. The next section has started.");
    }
    if (!prev || prev.sectionIndex !== v.sectionIndex || prev.status !== v.status) {
      s.active = null;
      s.times = {};
    }
    const pending = mergeAll(s.inflight, s.queue).find((e) => e.sectionIndex === v.sectionIndex)?.answers ?? {};
    setAnswers({ ...v.answers, ...pending });
    setFlags(v.flags);
    setView(v);
    setNow(Date.now());
  }, []);

  /** Sends what is queued, one save per section; on a failure the rest goes back to the queue. */
  const sendQueue = useCallback(async () => {
    const s = r.current;
    if (!s.queue.length) return;
    if (!navigator.onLine) {
      markOffline(true);
      return;
    }
    const batch = s.queue;
    const offlineBefore = s.offline;
    s.queue = [];
    s.inflight = batch;
    try {
      for (let i = 0; i < batch.length; i++) {
        const e = batch[i]!;
        let res: SaveAnswersResult;
        try {
          res = await io.current.driver.save({
            sectionIndex: e.sectionIndex,
            offline: offlineBefore,
            answers: e.answers,
            times: e.times,
          });
        } catch (err) {
          // Refused for good (e.g. the link no longer works): retrying can't help.
          if (err instanceof ApiError && err.status >= 400 && err.status < 500) continue;
          s.queue = mergeAll(batch.slice(i), s.queue);
          markOffline(true);
          return;
        }
        s.inflight = batch.slice(i + 1);
        if (res.rejected.length) {
          setLate(lateNotice(res.rejected.map((id) => e.numbers[id]!).filter(Boolean).sort((a, b) => a - b)));
        }
        apply(res.view, true);
      }
      if (!s.queue.length) markOffline(false);
    } finally {
      s.inflight = [];
      persist();
    }
  }, [apply]);

  const flush = useCallback(() => {
    const s = r.current;
    s.chain = s.chain.then(sendQueue);
    return s.chain;
  }, [sendQueue]);

  /** Credits the time since the last focus or answer to the question that had it, and moves on to `id`. */
  const track = (id: string | null) => {
    const s = r.current;
    const t = Date.now();
    if (s.active) s.times[s.active] = (s.times[s.active] ?? 0) + (t - s.since);
    s.active = id;
    s.since = t;
  };

  const focus = useCallback((id: string) => {
    if (r.current.active !== id) track(id);
  }, []);

  const answer = useCallback(
    (id: string, values: string[]) => {
      const s = r.current;
      const v = s.view;
      if (!v?.section || v.status !== "in_progress") return;
      track(id);
      const times: Record<string, number> = {};
      for (const [q, ms] of Object.entries(s.times)) times[q] = Math.min(MAX_QUESTION_MS, Math.round(ms));
      s.times = {};
      const number = v.section.questions.findIndex((q) => q.id === id) + 1;
      s.queue = merge(s.queue, { sectionIndex: v.sectionIndex, answers: { [id]: values }, times, numbers: { [id]: number } });
      persist();
      setAnswers((a) => ({ ...a, [id]: values }));
      void flush();
    },
    [flush],
  );

  const toggleFlag = useCallback(
    (id: string) => {
      const v = r.current.view;
      if (!v || v.status !== "in_progress") return;
      const flagged = !flags.includes(id);
      const without = (fs: string[]) => fs.filter((f) => f !== id);
      setFlags((fs) => (flagged ? [...without(fs), id] : without(fs)));
      io.current.driver.flag({ questionId: id, flagged }).then(
        (nv) => apply(nv, true),
        () => setFlags((fs) => (flagged ? without(fs) : [...without(fs), id])),
      );
    },
    [apply, flags],
  );

  /** Next section or submit: saves the section's answers first, then asks the server. */
  const advance = useCallback(
    async (last: boolean) => {
      const v = r.current.view;
      if (!v || v.status !== "in_progress") return;
      await flush();
      if (r.current.queue.some((e) => e.sectionIndex === v.sectionIndex)) return; // still offline: the bar says so
      try {
        const d = io.current.driver;
        apply(await (last ? d.submit(v.sectionIndex) : d.next(v.sectionIndex)), false);
      } catch (err) {
        io.current.notify(err instanceof Error ? err.message : String(err));
      }
    },
    [apply, flush],
  );

  // First load: the server view merged with what this device still has to send.
  useEffect(() => {
    let live = true;
    io.current.driver.load().then(
      (v) => {
        if (!live) return;
        apply(v, false);
        if (r.current.queue.length) void flush();
      },
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [apply, flush]);

  // Connection: back online sends the queue; offline shows the bar. The queue is retried every 5 s.
  useEffect(() => {
    const onOnline = () => {
      if (r.current.queue.length) void flush();
      else markOffline(false);
    };
    const onOffline = () => markOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const retry = setInterval(() => {
      if (r.current.queue.length) void flush();
    }, RETRY_MS);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearInterval(retry);
    };
  }, [flush]);

  // The clock: countdown, warnings, and one reload when a deadline passes.
  useEffect(() => {
    const id = setInterval(() => {
      const s = r.current;
      const t = Date.now();
      setNow(t);
      const v = s.view;
      if (!v || v.status !== "in_progress" || !v.deadlines) return;
      const sn = t + s.offset;
      const total = v.deadlines.total - sn;
      const sec = v.deadlines.section - sn;
      const warn = (key: string, left: number, at: number, message: string) => {
        if (!s.warned.has(key) && left <= at && left > at - 5000) {
          s.warned.add(key);
          io.current.notify(message);
        }
      };
      warn(`t5:${v.deadlines.total}`, total, 5 * 60_000, "5 minutes left in total.");
      warn(`t1:${v.deadlines.total}`, total, 60_000, "1 minute left in total. Unanswered questions score 0.");
      if (v.deadlines.section < v.deadlines.total) {
        warn(`s1:${v.sectionIndex}:${v.deadlines.section}`, sec, 60_000, "1 minute left in this section.");
      }

      const deadline = Math.min(v.deadlines.section, v.deadlines.total);
      if (sn < deadline || s.reloading || s.reloadedFor === deadline || t < s.retryAt) return;
      s.reloading = true;
      io.current.driver
        .load()
        .then((nv) => {
          const moved = nv.status !== v.status || nv.sectionIndex !== v.sectionIndex;
          // The server's clock may not be there yet: try again in a few seconds rather than on every tick.
          if (moved) s.reloadedFor = deadline;
          else s.retryAt = Date.now() + RETRY_MS;
          apply(nv, true);
        })
        .catch(() => {
          s.retryAt = Date.now() + RETRY_MS;
        })
        .finally(() => {
          s.reloading = false;
        });
    }, TICK_MS);
    return () => clearInterval(id);
  }, [apply]);

  const left =
    view?.status === "in_progress" && view.deadlines
      ? { total: view.deadlines.total - (now + r.current.offset), section: view.deadlines.section - (now + r.current.offset) }
      : null;

  return {
    view,
    error,
    answers,
    flags,
    offline,
    late,
    left,
    serverNow,
    answer,
    focus,
    toggleFlag,
    next: useCallback(() => advance(false), [advance]),
    submit: useCallback(() => advance(true), [advance]),
  };
}
