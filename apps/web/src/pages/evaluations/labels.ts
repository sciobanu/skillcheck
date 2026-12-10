import type { ActivitySummary } from "@skillcheck/engine";
import type { Decision } from "../../api";
import { dur, plural } from "../take/format";
import type { IconName } from "../../ui/Icon";

export type Result = "ok" | "warn" | "fail";

export const RESULT_LABEL: Record<Result, string> = { ok: "Meets thresholds", warn: "Review", fail: "Below thresholds" };
export const DECISION_LABEL: Record<Decision, string> = { advance: "Advance", hold: "Hold", reject: "Reject" };

/** Chip class and icon, as in the prototype. */
export const RESULT_CHIP: Record<Result, [string, IconName]> = { ok: ["ok", "verified"], warn: ["warn", "warning"], fail: ["fail", "cancel"] };
export const DECISION_CHIP: Record<Decision, [string, IconName]> = {
  advance: ["ok", "thumb_up"],
  hold: ["warn", "pause_circle"],
  reject: ["fail", "thumb_down"],
};

export const percent = (total: number, max: number): number => (max ? Math.round((total / max) * 100) : 0);

/** "+25%" for a time factor above 1. */
export const extraTime = (factor: number): string => `+${Math.round((factor - 1) * 100)}%`;

/** The prototype's `dt`: date and time, or "—". */
export const dt = (t: number | null): string =>
  t === null
    ? "—"
    : new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** The prototype's `actText`. */
export const activityText = (s: ActivitySummary): string =>
  s.leaves || s.copies || s.pastes
    ? [
        s.leaves ? `left the page ${plural(s.leaves, "time")} (${dur(s.awayMs)} away)` : "",
        s.copies ? `copied ${plural(s.copies, "time")}` : "",
        s.pastes ? `pasted ${plural(s.pastes, "time")}` : "",
      ]
        .filter(Boolean)
        .join(", ")
    : "stayed on the page";
