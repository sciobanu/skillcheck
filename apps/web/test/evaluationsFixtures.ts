import type { EvaluationRow, EvaluationsView } from "../src/api";

const at = (h: number, m = 0) => Date.UTC(2026, 11, 9, h, m);

export const row = (over: Partial<EvaluationRow> & { invitationId: string; name: string; email: string }): EvaluationRow => {
  const { name, email, ...rest } = over;
  return {
    candidate: { id: `c-${over.invitationId}`, name, email, extraTime: 0 },
    status: "not_started",
    attempts: 0,
    attemptId: null,
    score: null,
    sections: [],
    review: null,
    startedAt: null,
    submittedAt: null,
    timeSpentMs: null,
    autoSubmitted: false,
    timeFactor: 1,
    activity: null,
    fields: [],
    ...rest,
  };
};

export const submitted = (
  over: Partial<EvaluationRow> & { invitationId: string; name: string; email: string; total: number; startH: number },
): EvaluationRow => {
  const { total, startH, ...rest } = over;
  return row({
    status: "submitted",
    attempts: 1,
    attemptId: `a-${over.invitationId}`,
    score: { total, max: 10, result: total >= 7 ? "ok" : total >= 5 ? "warn" : "fail" },
    sections: [
      { id: "A", points: Math.min(total, 4), max: 4 },
      { id: "B", points: Math.max(0, total - 4), max: 6 },
    ],
    startedAt: at(startH),
    submittedAt: at(startH, 6),
    timeSpentMs: 6 * 60_000,
    activity: { leaves: 0, awayMs: 0, copies: 0, pastes: 0, captures: 0, selects: 0, closes: 0, closedMs: 0 },
    ...rest,
  });
};

export const view = (): EvaluationsView => ({
  project: { id: "p1", name: "Backend round", totalTimeMinutes: 8, sectionIds: ["A", "B"] },
  rows: [
    submitted({
      invitationId: "i1",
      name: "Ana Pop",
      email: "ana@example.test",
      total: 8,
      startH: 9,
      review: { decision: "advance", note: "Strong", decidedBy: "Ada Owner", decidedAt: at(12) },
      activity: { leaves: 2, awayMs: 45_000, copies: 0, pastes: 1, captures: 0, selects: 0, closes: 0, closedMs: 0 },
    }),
    submitted({
      invitationId: "i2",
      name: "Bogdan Ionescu",
      email: "bogdan@example.test",
      total: 4,
      startH: 10,
      autoSubmitted: true,
      timeFactor: 1.25,
      timeSpentMs: 10 * 60_000,
    }),
    row({ invitationId: "i3", name: "Carla Dinu", email: "carla@example.test", status: "in_progress", attempts: 1 }),
    row({ invitationId: "i4", name: "Dan Radu", email: "dan@example.test" }),
  ],
});
