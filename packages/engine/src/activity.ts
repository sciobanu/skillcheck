export type ActivityEvent = { t: number; k: 'leave' | 'return' | 'copy' | 'paste' };
export interface ActivitySummary { leaves: number; awayMs: number; copies: number; pastes: number }

/** Counts the recorded page events; time away runs from each `leave` to the next `return`, or to `end`. */
export function activitySummary(events: ActivityEvent[], end: number): ActivitySummary {
  const s: ActivitySummary = { leaves: 0, awayMs: 0, copies: 0, pastes: 0 };
  let leftAt: number | null = null;
  for (const e of events) {
    if (e.k === 'leave') {
      s.leaves++;
      leftAt ??= e.t;
    } else if (e.k === 'return') {
      if (leftAt !== null) s.awayMs += Math.max(0, e.t - leftAt);
      leftAt = null;
    } else if (e.k === 'copy') s.copies++;
    else s.pastes++;
  }
  if (leftAt !== null) s.awayMs += Math.max(0, end - leftAt);
  return s;
}
