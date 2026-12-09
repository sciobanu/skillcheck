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

export function submit(f: AssessmentFile, c: AttemptClock, now: number, auto: boolean): AttemptClock {
  return { ...withSectionTime(f, c, now), status: 'submitted', submittedAt: now, autoSubmitted: auto };
}

function advance(f: AssessmentFile, c: AttemptClock, at: number, auto: boolean): AttemptClock {
  if (c.sectionIndex >= f.sections.length - 1) return submit(f, c, at, auto);
  return { ...withSectionTime(f, c, at), sectionIndex: c.sectionIndex + 1, sectionStartedAt: at };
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
