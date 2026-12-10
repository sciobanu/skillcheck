import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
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
  events(events: ActivityEvent[], init?: { keepalive?: boolean }): Promise<void>;
  next(sectionIndex: number): Promise<AttemptView>;
  submit(sectionIndex: number): Promise<AttemptView>;
  /** `localStorage` key for answers not yet saved; without one nothing is kept on the device. */
  queueKey?: string;
};

export const serverDriver = (token: string): AttemptDriver => ({
  load: () => getAttempt(token),
  save: (b) => saveAnswers(token, b),
  flag: (b) => setFlag(token, b),
  events: (e, init) => sendEvents(token, e, init),
  next: (i) => nextSection(token, i),
  submit: (i) => submitAttempt(token, i),
  queueKey: queueKeyOf(token),
});

/** Where a candidate link keeps the answers not yet saved. */
export const queueKeyOf = (token: string) => `vettora-answers:${token}`;

/** Answers of one section waiting to be saved, with the time spent and the question numbers the candidate saw. */
type Entry = {
  /** The attempt the answers belong to (its `startedAt`): a retake on the same link must not pick them up. */
  attempt: number;
  sectionIndex: number;
  answers: Record<string, string[]>;
  times: Record<string, number>;
  numbers: Record<string, number>;
  /** Queued while offline (or found on the device after a reload): sent with the longer offline grace. */
  offline?: boolean;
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
    attempt: e.attempt,
    sectionIndex: e.sectionIndex,
    answers: { ...old.answers, ...e.answers },
    times,
    numbers: { ...old.numbers, ...e.numbers },
    offline: !!(old.offline || e.offline),
  };
  return queue.map((x) => (x === old ? merged : x));
}
const mergeAll = (base: Entry[], newer: Entry[]) => newer.reduce(merge, base);

function readQueue(key?: string): Entry[] {
  if (!key) return [];
  try {
    const q: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    // Whatever is still on the device after a reload could not be sent in time: it counts as offline.
    return Array.isArray(q) ? q.filter(isEntry).map((e) => ({ ...e, offline: true })) : [];
  } catch {
    return [];
  }
}
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const recordOf = (x: unknown, ok: (v: unknown) => boolean) => isRecord(x) && Object.values(x).every(ok);
const isNumber = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** A stored entry this version can send; anything else on the device is dropped. */
function isEntry(x: unknown): x is Entry {
  return (
    isRecord(x) &&
    isNumber(x.attempt) &&
    Number.isInteger(x.sectionIndex) &&
    (x.sectionIndex as number) >= 0 &&
    recordOf(x.answers, (v) => Array.isArray(v) && v.every((o) => typeof o === "string")) &&
    recordOf(x.times, isNumber) &&
    recordOf(x.numbers, isNumber)
  );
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

/** Forgets whatever an earlier attempt left on the device for this link (a new attempt starts clean). */
export const forgetStored = (token: string) => writeQueue(queueKeyOf(token), []);

/** Whether this device still holds answers for the link. */
export const hasStored = (token: string) => readQueue(queueKeyOf(token)).length > 0;

/** Refused for good (e.g. the link no longer works): retrying can't help. */
export const refused = (err: unknown) => err instanceof ApiError && err.status >= 400 && err.status < 500;

/**
 * Sends the answers this device still holds for a submitted attempt (the page was closed while offline), with the
 * offline grace; the server decides whether they still count. Entries of other attempts are dropped; entries that
 * could not reach the server stay for the next visit.
 */
export async function sendStored(driver: AttemptDriver, attempt: number): Promise<void> {
  const key = driver.queueKey;
  const stored = readQueue(key).filter((e) => e.attempt === attempt);
  writeQueue(key, []); // taken: a second call (another render) finds nothing to send
  const left: Entry[] = [];
  for (const e of stored) {
    try {
      await driver.save({ sectionIndex: e.sectionIndex, offline: true, answers: e.answers, times: e.times });
    } catch (err) {
      if (!refused(err)) left.push(e);
    }
  }
  if (left.length) writeQueue(key, mergeAll(readQueue(key), left));
}

/** A late answer: numbers restart in every section, so the section and question id tell answers apart. */
type Late = { sectionIndex: number; id: string; number: number };

/** The late answers of the notice shown so far with those `e` adds, each once, in section and question order. */
function addLate(shown: Late[], e: Entry, rejected: string[]): Late[] {
  const added = rejected
    .map((id) => ({ sectionIndex: e.sectionIndex, id, number: e.numbers[id] ?? 0 }))
    .filter((l) => l.number && !shown.some((x) => x.sectionIndex === l.sectionIndex && x.id === l.id));
  return [...shown, ...added].sort((a, b) => a.sectionIndex - b.sectionIndex || a.number - b.number);
}
const lateNoticeOf = (late: Late[]) => lateNotice(late.map((l) => l.number));

/** A ref whose initial value is built on the first render only. */
function useLazyRef<T>(init: () => T): MutableRefObject<T> {
  const r = useRef<T | null>(null);
  if (r.current === null) r.current = init();
  return r as MutableRefObject<T>;
}

/**
 * The thank-you page's sender for answers this device still holds for the submitted `attempt` (the page was closed
 * while offline): read from the device once, sent with the offline grace, and retried when back online and every
 * 5 s until none are left; the server decides whether they still count. Entries of other attempts are dropped.
 * Returns the late-answer notice for those the server refused, or null.
 */
export function useStoredAnswers(driver: AttemptDriver | undefined, attempt: number | undefined): string | null {
  const [late, setLate] = useState<string | null>(null);
  const io = useRef(driver);
  io.current = driver;
  const r = useLazyRef(() => ({
    queue: driver && attempt !== undefined ? readQueue(driver.queueKey).filter((e) => e.attempt === attempt) : [],
    late: [] as Late[],
    sending: false,
  }));

  useEffect(() => {
    const s = r.current;
    const d = io.current;
    if (!d) return;
    const send = async () => {
      if (s.sending || !s.queue.length) return;
      s.sending = true;
      try {
        for (const e of [...s.queue]) {
          try {
            const res = await d.save({ sectionIndex: e.sectionIndex, offline: true, answers: e.answers, times: e.times });
            if (res.rejected.length) {
              s.late = addLate(s.late, e, res.rejected);
              setLate(lateNoticeOf(s.late));
            }
          } catch (err) {
            if (!refused(err)) continue; // stays for the next try
          }
          s.queue = s.queue.filter((x) => x !== e);
          writeQueue(d.queueKey, s.queue);
        }
      } catch {
        // Something unexpected: what is left is tried again later.
      } finally {
        s.sending = false;
        if (!s.queue.length) clearInterval(retry);
      }
    };
    const onOnline = () => void send();
    const retry = setInterval(onOnline, RETRY_MS);
    window.addEventListener("online", onOnline);
    writeQueue(d.queueKey, s.queue); // drops what other attempts left behind
    void send();
    return () => {
      window.removeEventListener("online", onOnline);
      clearInterval(retry);
    };
  }, [r]);

  return late;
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
  const r = useLazyRef(() => ({
    view: null as AttemptView | null,
    offset: 0,
    /** Filled from the device once the first view names the attempt (see the first load). */
    queue: [] as Entry[],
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
    /** Flags as the server last reported them, and the flag requests still in flight (latest wish per question). */
    serverFlags: [] as string[],
    flagWish: new Map<string, { flagged: boolean; seq: number }>(),
    flagSeq: 0,
    /** The answers the late-answer notice names so far. */
    late: [] as Late[],
  }));

  const serverNow = useCallback(() => Date.now() + r.current.offset, []);

  const persist = () => writeQueue(io.current.driver.queueKey, mergeAll(r.current.inflight, r.current.queue));
  const markOffline = (off: boolean) => {
    r.current.offline = off;
    setOffline(off);
  };

  /** The server's flags with the flag requests still in flight laid over them. */
  const showFlags = () => {
    const s = r.current;
    let fs = s.serverFlags;
    for (const [id, w] of s.flagWish) fs = w.flagged ? [...fs.filter((f) => f !== id), id] : fs.filter((f) => f !== id);
    setFlags(fs);
  };

  /**
   * Takes a view from the server; `timed` views may have moved on because time ran out.
   * A flag response (`flagOnly`) may have been overtaken by a save, so its answers are ignored while the section is the same.
   * A view older than the one shown (a slow response) is dropped: it could bring back a section that has ended.
   */
  const apply = useCallback((v: AttemptView, timed: boolean, flagOnly = false) => {
    const s = r.current;
    const prev = s.view;
    if (prev && v.serverNow < prev.serverNow) {
      showFlags(); // a settled flag request may still need to leave the display
      return;
    }
    s.offset = v.serverNow - Date.now();
    s.view = v;
    if (timed && prev?.status === "in_progress") {
      if (v.status === "submitted") io.current.notify("Time is up. Your answers were submitted.");
      else if (v.sectionIndex > prev.sectionIndex) io.current.notify("Time for that section ended. The next section has started.");
    }
    const moved = !prev || prev.sectionIndex !== v.sectionIndex || prev.status !== v.status;
    if (moved) {
      s.active = null;
      s.times = {};
    }
    if (moved || !flagOnly) {
      const pending = mergeAll(s.inflight, s.queue).find((e) => e.sectionIndex === v.sectionIndex)?.answers ?? {};
      setAnswers({ ...v.answers, ...pending });
    }
    s.serverFlags = v.flags;
    showFlags();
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
    let i = 0;
    try {
      for (; i < batch.length; i++) {
        const e = batch[i]!;
        let res: SaveAnswersResult;
        try {
          res = await io.current.driver.save({
            sectionIndex: e.sectionIndex,
            offline: offlineBefore || !!e.offline,
            answers: e.answers,
            times: e.times,
          });
        } catch (err) {
          if (refused(err)) continue;
          s.queue = mergeAll(batch.slice(i), s.queue);
          markOffline(true);
          return;
        }
        s.inflight = batch.slice(i + 1);
        if (res.rejected.length) {
          s.late = addLate(s.late, e, res.rejected);
          setLate(lateNoticeOf(s.late));
        }
        apply(res.view, true);
      }
      if (!s.queue.length) markOffline(false);
    } catch {
      // Something unexpected (e.g. an odd response): keep what wasn't confirmed and try again later.
      s.queue = mergeAll(batch.slice(i), s.queue);
      markOffline(true);
    } finally {
      s.inflight = [];
      persist();
    }
  }, [apply]);

  const flush = useCallback(() => {
    const s = r.current;
    // Never leave the chain rejected: later saves would be skipped for good.
    s.chain = s.chain.then(sendQueue).catch(() => markOffline(true));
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
      s.queue = merge(s.queue, {
        attempt: v.startedAt,
        sectionIndex: v.sectionIndex,
        answers: { [id]: values },
        times,
        numbers: { [id]: number },
        offline: s.offline || !navigator.onLine,
      });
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
      const s = r.current;
      const flagged = !flags.includes(id);
      const seq = ++s.flagSeq;
      s.flagWish.set(id, { flagged, seq });
      showFlags();
      const settle = () => {
        if (s.flagWish.get(id)?.seq === seq) s.flagWish.delete(id);
      };
      io.current.driver.flag({ questionId: id, flagged }).then(
        (nv) => {
          settle();
          apply(nv, true, true);
        },
        () => {
          settle();
          showFlags();
        },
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

  // First load: the server view merged with what this device still has to send for this attempt.
  useEffect(() => {
    let live = true;
    io.current.driver.load().then(
      (v) => {
        if (!live) return;
        const s = r.current;
        s.queue = mergeAll(readQueue(io.current.driver.queueKey).filter((e) => e.attempt === v.startedAt), s.queue);
        persist(); // drops what other attempts left behind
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
