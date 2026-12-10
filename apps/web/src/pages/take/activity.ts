import { useEffect, useRef } from "react";
import type { ActivityEvent } from "../../api";

const MAX_EVENTS = 400;
const BATCH = 50;
const SEND_EVERY_MS = 3000;

/**
 * Records leaving and returning to the page, copy and paste, the way the prototype's `logEv` does:
 * a `leave` right after a `leave` and a `return` that doesn't follow a `leave` are dropped,
 * and at most 400 events are kept per page. Events are sent in batches every few seconds and when the page is hidden,
 * then with `keepalive` so the last batch still arrives when the tab is closing.
 */
export function useActivity(
  enabled: boolean,
  send: (events: ActivityEvent[], init?: { keepalive?: boolean }) => Promise<void>,
  now: () => number,
) {
  const r = useRef({ buffer: [] as ActivityEvent[], last: null as ActivityEvent["k"] | null, count: 0, sending: false });
  const io = useRef({ send, now });
  io.current = { send, now };

  useEffect(() => {
    if (!enabled) return;
    const s = r.current;

    const flush = async (keepalive = false) => {
      if (s.sending || !s.buffer.length) return;
      s.sending = true;
      const batch = s.buffer.splice(0, BATCH);
      try {
        await io.current.send(batch, keepalive ? { keepalive } : undefined);
      } catch {
        s.buffer.unshift(...batch);
      } finally {
        s.sending = false;
      }
    };
    const log = (k: ActivityEvent["k"]) => {
      if (k === "leave" && s.last === "leave") return;
      if (k === "return" && s.last !== "leave") return;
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
    const onHide = () => void flush(true);

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    window.addEventListener("pagehide", onHide);
    const timer = setInterval(() => void flush(), SEND_EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      window.removeEventListener("pagehide", onHide);
      clearInterval(timer);
      void flush();
    };
  }, [enabled]);
}
