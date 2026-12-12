/**
 * Page events from the candidate's browser. `close` is sent when the page is unloaded (tab closed, page reloaded,
 * browser quit), `reopen` when the test page loads again for an attempt that was started elsewhere, `capture` when a
 * screen capture key (Print Screen, or a snipping shortcut the browser sees) is pressed on the page, `select` when the
 * candidate selects a piece of text on the page (20 characters or more).
 */
export type ActivityEvent = { t: number; k: 'leave' | 'return' | 'copy' | 'paste' | 'capture' | 'select' | 'close' | 'reopen' };
export interface ActivitySummary {
  leaves: number;
  awayMs: number;
  copies: number;
  pastes: number;
  captures: number;
  selects: number;
  closes: number;
  closedMs: number;
}
export interface ActivityPeriod { from: number; to: number }
/** An event as listed for the hiring team; `after` is the time away (or closed) that a `return` (or `reopen`) ends. */
export type ActivityLine<E extends ActivityEvent> = E & { after?: number };
export interface ActivityLog<E extends ActivityEvent> {
  lines: ActivityLine<E>[];
  away: ActivityPeriod[];
  closed: ActivityPeriod[];
  summary: ActivitySummary;
}

/** The browser hides the page just before it unloads it: a `leave` this close to a `close` is part of the close. */
const CLOSE_GAP_MS = 1500;

/**
 * Reads the recorded events into periods away from the page, periods the page was closed, and the lines to list.
 * Time away runs from a `leave` to the next `return`; closed time from a `close` to the next `reopen`. A period
 * still open at `end` runs to `end`. A `reopen` with no `close` before it (the browser crashed or was killed) ends
 * any time away and is listed on its own.
 */
export function activityLog<E extends ActivityEvent>(events: E[], end: number): ActivityLog<E> {
  const lines: ActivityLine<E>[] = [];
  const away: ActivityPeriod[] = [];
  const closed: ActivityPeriod[] = [];
  let copies = 0;
  let pastes = 0;
  let captures = 0;
  let selects = 0;
  let leave: { t: number; line: ActivityLine<E> } | null = null;
  let closedAt: number | null = null;
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    if (e.k === 'leave') {
      if (leave || closedAt !== null) continue;
      const line = { ...e };
      leave = { t: e.t, line };
      lines.push(line);
    } else if (e.k === 'return') {
      if (!leave) continue;
      away.push({ from: leave.t, to: e.t });
      lines.push({ ...e, after: e.t - leave.t });
      leave = null;
    } else if (e.k === 'close') {
      if (closedAt !== null) continue;
      if (leave) {
        if (e.t - leave.t < CLOSE_GAP_MS) lines.splice(lines.indexOf(leave.line), 1);
        else away.push({ from: leave.t, to: e.t });
        leave = null;
      }
      closedAt = e.t;
      lines.push({ ...e });
    } else if (e.k === 'reopen') {
      if (closedAt !== null) {
        closed.push({ from: closedAt, to: e.t });
        lines.push({ ...e, after: e.t - closedAt });
        closedAt = null;
      } else {
        if (leave) away.push({ from: leave.t, to: e.t });
        leave = null;
        lines.push({ ...e });
      }
    } else {
      if (e.k === 'copy') copies++;
      else if (e.k === 'paste') pastes++;
      else if (e.k === 'capture') captures++;
      else selects++;
      lines.push({ ...e });
    }
  }
  if (leave) away.push({ from: leave.t, to: Math.max(leave.t, end) });
  if (closedAt !== null) closed.push({ from: closedAt, to: Math.max(closedAt, end) });
  const sum = (ps: ActivityPeriod[]) => ps.reduce((n, p) => n + (p.to - p.from), 0);
  return {
    lines,
    away,
    closed,
    summary: { leaves: away.length, awayMs: sum(away), copies, pastes, captures, selects, closes: closed.length, closedMs: sum(closed) },
  };
}

/** Counts the recorded page events (see `activityLog`). */
export function activitySummary(events: ActivityEvent[], end: number): ActivitySummary {
  return activityLog(events, end).summary;
}
