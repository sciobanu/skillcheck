import { OFFLINE_GRACE_MS, ONLINE_GRACE_MS } from './constants.js';
import type { AssessmentFile } from './types.js';

const MINUTE_MS = 60_000;

export interface AttemptClock {
  status: 'in_progress' | 'submitted';
  startedAt: number;
  timeFactor: number;
  sectionIndex: number;
  sectionStartedAt: number;
  sectionTimes: Record<string, number>;
  /** Ids of sections that ended by time (including the last one on a submission by time). */
  timedOut: string[];
  submittedAt?: number;
  autoSubmitted?: boolean;
}

export function startClock(now: number, timeFactor: number): AttemptClock {
  return {
    status: 'in_progress',
    startedAt: now,
    timeFactor,
    sectionIndex: 0,
    sectionStartedAt: now,
    sectionTimes: {},
    timedOut: [],
  };
}

export function deadlines(f: AssessmentFile, c: AttemptClock): { total: number; section: number } {
  const total = c.startedAt + f.totalTimeMinutes * MINUTE_MS * c.timeFactor;
  const limit = f.sections[c.sectionIndex]?.timeLimitMinutes;
  const section = limit ? Math.min(total, c.sectionStartedAt + limit * MINUTE_MS * c.timeFactor) : total;
  return { total, section };
}

function withSectionTime(f: AssessmentFile, c: AttemptClock, at: number): AttemptClock {
  const s = f.sections[c.sectionIndex];
  if (!s) return { ...c, sectionTimes: { ...c.sectionTimes } };
  return { ...c, sectionTimes: { ...c.sectionTimes, [s.id]: Math.max(0, at - c.sectionStartedAt) } };
}

function withTimedOut(f: AssessmentFile, c: AttemptClock, auto: boolean): AttemptClock {
  const id = f.sections[c.sectionIndex]?.id;
  const timedOut = auto && id !== undefined && !c.timedOut.includes(id) ? [...c.timedOut, id] : [...c.timedOut];
  return { ...c, timedOut };
}

export function submit(f: AssessmentFile, c: AttemptClock, now: number, auto: boolean): AttemptClock {
  if (c.status === 'submitted') return c;
  return { ...withTimedOut(f, withSectionTime(f, c, now), auto), status: 'submitted', submittedAt: now, autoSubmitted: auto };
}

function advance(f: AssessmentFile, c: AttemptClock, at: number, auto: boolean): AttemptClock {
  if (c.status === 'submitted') return c;
  if (c.sectionIndex >= f.sections.length - 1) return submit(f, c, at, auto);
  return { ...withTimedOut(f, withSectionTime(f, c, at), auto), sectionIndex: c.sectionIndex + 1, sectionStartedAt: at };
}

export function nextSection(f: AssessmentFile, c: AttemptClock, now: number): AttemptClock {
  return advance(f, c, now, false);
}

export function advanceByClock(
  f: AssessmentFile,
  c: AttemptClock,
  now: number,
): { clock: AttemptClock; changed: boolean } {
  let clock = c;
  let changed = false;
  for (let i = 0; i <= f.sections.length && clock.status === 'in_progress'; i++) {
    const d = deadlines(f, clock);
    if (d.section < d.total && now >= d.section) {
      clock = advance(f, clock, d.section, true);
      changed = true;
    } else if (now >= d.total) {
      clock = submit(f, clock, d.total, true);
      changed = true;
    } else {
      break;
    }
  }
  return { clock, changed };
}

export function acceptsAnswer(
  f: AssessmentFile,
  c: AttemptClock,
  questionSectionIndex: number,
  arrivedAt: number,
  afterOffline: boolean,
): boolean {
  const grace = afterOffline ? OFFLINE_GRACE_MS : ONLINE_GRACE_MS;
  // An answer exactly `grace` late is still accepted, so the clock is replayed to 1 ms before arrivedAt - grace.
  const { clock } = advanceByClock(f, c, arrivedAt - grace - 1);
  return clock.status === 'in_progress' && clock.sectionIndex === questionSectionIndex;
}

/** Start and end (null while the section has not ended) of a section, derived from the recorded section times. */
export function sectionWindow(
  f: AssessmentFile,
  c: AttemptClock,
  index: number,
): { start: number; end: number | null } {
  let start = c.startedAt;
  for (let i = 0; i < index; i++) start += c.sectionTimes[f.sections[i]?.id ?? ''] ?? 0;
  const used = c.sectionTimes[f.sections[index]?.id ?? ''];
  return { start, end: used === undefined ? null : start + used };
}

/**
 * Like acceptsAnswer, but for a clock the server has already advanced to the current time and stored:
 * the current section accepts until its deadline plus grace; an ended section accepts only if it ended by time.
 */
export function acceptsStoredAnswer(
  f: AssessmentFile,
  c: AttemptClock,
  sectionIndex: number,
  arrivedAt: number,
  afterOffline: boolean,
): boolean {
  const grace = afterOffline ? OFFLINE_GRACE_MS : ONLINE_GRACE_MS;
  const section = f.sections[sectionIndex];
  if (!section) return false;
  if (c.status === 'in_progress' && sectionIndex === c.sectionIndex) {
    return arrivedAt <= deadlines(f, c).section + grace;
  }
  if (c.status === 'in_progress' && sectionIndex > c.sectionIndex) return false;
  if (!c.timedOut.includes(section.id)) return false;
  const { end } = sectionWindow(f, c, sectionIndex);
  return end !== null && arrivedAt <= end + grace;
}
