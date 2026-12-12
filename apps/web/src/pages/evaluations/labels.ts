import { activityLog, type ActivitySummary } from "@skillcheck/engine";
import type { Decision, EvaluationDetail } from "../../api";
import { dur, plural } from "../take/format";
import type { MantineColor } from "@mantine/core";
import type { IconName } from "../../ui/Icon";

export type Result = "ok" | "warn" | "fail";

export const RESULT_LABEL: Record<Result, string> = { ok: "Meets thresholds", warn: "Review", fail: "Below thresholds" };
export const DECISION_LABEL: Record<Decision, string> = { advance: "Advance", hold: "Hold", reject: "Reject" };

/** Badge colour and icon. */
export const RESULT_CHIP: Record<Result, [MantineColor, IconName]> = { ok: ["green", "verified"], warn: ["yellow", "warning"], fail: ["red", "cancel"] };
export const DECISION_CHIP: Record<Decision, [MantineColor, IconName]> = {
  advance: ["green", "thumb_up"],
  hold: ["orange", "pause_circle"],
  reject: ["red", "thumb_down"],
};

export const percent = (total: number, max: number): number => (max ? Math.round((total / max) * 100) : 0);

/** "+25%" for a time factor above 1. */
export const extraTime = (factor: number): string => `+${Math.round((factor - 1) * 100)}%`;

/** The prototype's `dt`: date and time, or "—". */
export const dt = (t: number | null): string =>
  t === null
    ? "—"
    : new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Whether the candidate did anything worth reporting: left or closed the page, copied, pasted, selected text or captured the screen. */
export const anyActivity = (s: ActivitySummary): boolean => Boolean(s.leaves || s.closes || s.copies || s.pastes || s.captures || s.selects);

/** The prototype's `actText`, with closing the page. */
export const activityText = (s: ActivitySummary): string =>
  anyActivity(s)
    ? [
        s.leaves ? `left the page ${plural(s.leaves, "time")} (${dur(s.awayMs)} away)` : "",
        s.closes ? `closed the page ${plural(s.closes, "time")} (${dur(s.closedMs)} until it was opened again)` : "",
        s.copies ? `copied ${plural(s.copies, "time")}` : "",
        s.pastes ? `pasted ${plural(s.pastes, "time")}` : "",
        s.captures ? `pressed a screen capture key ${plural(s.captures, "time")}` : "",
        s.selects ? `selected text ${plural(s.selects, "time")}` : "",
      ]
        .filter(Boolean)
        .join(", ")
    : "stayed on the page";

/** One line of the event list: `label` is red when `incident` (closing or reopening the page). */
export type EventLine = { at: string; label: string; rest: string; incident: boolean };

/** The recorded events as listed under the timeline, with the time away a return (or reopen) ends. */
export function eventLines(e: Pick<EvaluationDetail, "events" | "clock" | "drawn">): EventLine[] {
  const end = e.clock.submittedAt ?? e.clock.startedAt;
  return activityLog(e.events, end).lines.map((ev) => {
    const section = e.drawn.sections[ev.s];
    const where = section ? ` · section ${section.id}` : "";
    const after = ev.after !== undefined ? ` after ${dur(ev.after)}` : "";
    const at = dur(ev.t - e.clock.startedAt);
    switch (ev.k) {
      case "leave":
        return { at, label: "Left the page", rest: where, incident: false };
      case "return":
        return { at, label: `Came back${after}`, rest: where, incident: false };
      case "copy":
        return { at, label: "Copied text", rest: where, incident: false };
      case "paste":
        return { at, label: "Pasted text", rest: where, incident: false };
      case "capture":
        return { at, label: "Screen capture key", rest: where, incident: false };
      case "select":
        return { at, label: "Selected text", rest: where, incident: false };
      case "close":
        return { at, label: "Closed or reloaded the page", rest: where, incident: true };
      case "reopen":
        return { at, label: "Opened the test again", rest: after + where, incident: true };
    }
  });
}
