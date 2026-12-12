import { useEffect, useRef } from "react";
import type { ActivityEvent } from "../../api";

const MAX_EVENTS = 400;

/** Links whose attempt this page load started. Opening the test of any other running attempt is a reopen. */
const startedHere = new Set<string>();
const reopenLogged = new Set<string>();
/** Called when this page starts the attempt of `token`, so its test page doesn't count as a reopen. */
export const markStarted = (token: string) => void startedHere.add(token);
/** The key `useActivity` logs a `reopen` for: the token, unless this page load started that attempt. */
export const reopenKeyFor = (token: string): string | null => (startedHere.has(token) ? null : token);
/** Forgets what this page load started and reopened, as a new page load would (for tests). */
export const forgetPageLoad = () => {
  startedHere.clear();
  reopenLogged.clear();
};
const BATCH = 50;
const SEND_EVERY_MS = 3000;
/** A selection is recorded from this many characters, once it has stopped changing for SELECT_SETTLE_MS. */
export const SELECT_MIN = 20;
export const SELECT_SETTLE_MS = 500;

/**
 * Records leaving and returning to the page, copy and paste, the way the prototype's `logEv` does:
 * a `leave` right after a `leave` and a `return` that doesn't follow a `leave` are dropped,
 * and at most 400 events are kept per page. Events are sent in batches every few seconds and when the page is hidden,
 * always with `keepalive` (batches are small) so a batch still arrives when the tab closes while it is on its way.
 * Hiding the page sends at once, even while a timed send is still on its way.
 * Unloading the page (closed, reloaded, browser quit; not a page kept in the back/forward cache) logs a `close`.
 * With a `reopenKey` (the test opened for an attempt started on another page load), a `reopen` is logged once.
 */
export function useActivity(
  enabled: boolean,
  send: (events: ActivityEvent[], init?: { keepalive?: boolean }) => Promise<void>,
  now: () => number,
  reopenKey: string | null = null,
) {
  const r = useRef({ buffer: [] as ActivityEvent[], last: null as ActivityEvent["k"] | null, count: 0, sending: 0 });
  const io = useRef({ send, now, reopenKey });
  io.current = { send, now, reopenKey };

  useEffect(() => {
    if (!enabled) return;
    const s = r.current;

    const flush = async (hiding = false) => {
      if ((s.sending && !hiding) || !s.buffer.length) return;
      s.sending++;
      const batch = s.buffer.splice(0, BATCH);
      try {
        await io.current.send(batch, { keepalive: true });
      } catch {
        s.buffer.unshift(...batch);
      } finally {
        s.sending--;
      }
    };
    const log = (k: ActivityEvent["k"]) => {
      if (k === "leave" && s.last === "leave") return;
      if (k === "return" && s.last !== "leave") return;
      if (k === "close" && s.last === "close") return;
      if (s.count >= MAX_EVENTS) return;
      s.count++;
      s.last = k;
      s.buffer.push({ t: io.current.now(), k });
    };

    const onVisibility = () => {
      log(document.hidden ? "leave" : "return");
      if (document.hidden) void flush(true);
    };
    const onBlur = () => log("leave");
    const onFocus = () => log("return");
    const onCopy = () => log("copy");
    const onPaste = () => log("paste");
    // Print Screen (Windows and Linux deliver its keyup, some browsers its keydown too: one capture per second), and
    // the snipping shortcuts the page may see: Win+Shift+S, Cmd+Shift+3/4/5. Captures made with the OS tools or
    // another device while the page has no focus are never seen.
    let capturedAt = -Infinity;
    const onKey = (e: KeyboardEvent) => {
      const snip = e.type === "keydown" && e.shiftKey && e.metaKey && /^(KeyS|Digit[345])$/.test(e.code);
      if (e.key !== "PrintScreen" && !snip) return;
      const now = Date.now();
      if (now - capturedAt < 1000) return;
      capturedAt = now;
      log("capture");
    };
    // Selecting text: recorded once the selection has stopped changing for half a second, when it holds 20 characters or
    // more and isn't the text just recorded (short selections happen while reading and clicking).
    let selectTimer: ReturnType<typeof setTimeout> | undefined;
    let selected = "";
    const onSelection = () => {
      clearTimeout(selectTimer);
      selectTimer = setTimeout(() => {
        const text = (document.getSelection()?.toString() ?? "").trim();
        if (text.length < SELECT_MIN || text === selected) {
          if (!text) selected = "";
          return;
        }
        selected = text;
        log("select");
      }, SELECT_SETTLE_MS);
    };
    const onHide = (e: PageTransitionEvent) => {
      if (!e.persisted) log("close");
      void flush(true);
    };
    const key = io.current.reopenKey;
    if (key && !reopenLogged.has(key)) {
      reopenLogged.add(key);
      log("reopen");
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    document.addEventListener("selectionchange", onSelection);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("pagehide", onHide);
    const timer = setInterval(() => void flush(), SEND_EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("selectionchange", onSelection);
      clearTimeout(selectTimer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("pagehide", onHide);
      clearInterval(timer);
      void flush();
    };
  }, [enabled]);
}
