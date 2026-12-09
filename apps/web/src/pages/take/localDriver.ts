import {
  advanceByClock,
  deadlines,
  drawAssessment,
  gradeAttempt,
  nextSection,
  publicSection,
  seededRng,
  startClock,
  submit,
  type AssessmentFile,
  type AttemptClock,
  type GradeResult,
} from "@skillcheck/engine";
import type { AttemptView } from "../../api";
import type { AttemptDriver } from "./useAttempt";

/** An attempt that lives in memory, run by the same engine as the server's: the admin's "Preview as candidate". */
export type LocalAttempt = AttemptDriver & {
  /** Moves on as if the candidate pressed Next section, or submits from the last section. */
  skip(): void;
  /** Whether the current section is the last one. */
  isLast(): boolean;
  /** The grade and time used once the attempt is submitted. */
  outcome(): { grade: GradeResult; usedMs: number } | null;
};

/**
 * No `queueKey`: the test page then keeps nothing on the device, so a preview never touches the candidate's storage,
 * and it never calls the server's `/api/take` routes.
 */
export function localDriver(file: AssessmentFile, onChange: () => void = () => {}, timeFactor = 1): LocalAttempt {
  const drawn = drawAssessment(file, seededRng(crypto.randomUUID()));
  let clock: AttemptClock = startClock(Date.now(), timeFactor);
  let answers: Record<string, string[]> = {};
  const flags = new Set<string>();

  const catchUp = () => {
    const r = advanceByClock(drawn, clock, Date.now());
    clock = r.clock;
    if (r.changed) setTimeout(onChange);
  };

  const view = (): AttemptView => {
    const base = {
      status: clock.status,
      serverNow: Date.now(),
      sectionIndex: clock.sectionIndex,
      submittedAt: clock.submittedAt ?? null,
      autoSubmitted: clock.autoSubmitted ?? false,
      startedAt: clock.startedAt,
    };
    if (clock.status === "submitted") return { ...base, section: null, deadlines: null, answers: {}, flags: [] };
    const ids = drawn.sections[clock.sectionIndex]!.questions.map((q) => q.id);
    return {
      ...base,
      section: publicSection(drawn, clock.sectionIndex),
      deadlines: deadlines(drawn, clock),
      answers: Object.fromEntries(ids.filter((id) => answers[id]).map((id) => [id, answers[id]!])),
      flags: ids.filter((id) => flags.has(id)),
    };
  };

  const last = () => clock.sectionIndex >= drawn.sections.length - 1;

  return {
    load: async () => {
      catchUp();
      return view();
    },
    save: async (b) => {
      catchUp();
      const ids = Object.keys(b.answers);
      const known = new Set(drawn.sections[b.sectionIndex]?.questions.map((q) => q.id));
      const next = { ...answers };
      for (const id of ids) {
        if (!known.has(id)) continue;
        if (b.answers[id]!.length === 0) delete next[id];
        else next[id] = b.answers[id]!;
      }
      answers = next;
      return { accepted: ids, rejected: [], view: view() };
    },
    flag: async ({ questionId, flagged }) => {
      catchUp();
      if (flagged) flags.add(questionId);
      else flags.delete(questionId);
      return view();
    },
    events: async () => {},
    next: async (sectionIndex) => {
      catchUp();
      if (clock.status === "in_progress" && sectionIndex === clock.sectionIndex && !last()) {
        clock = nextSection(drawn, clock, Date.now());
        onChange();
      }
      return view();
    },
    submit: async (sectionIndex) => {
      catchUp();
      if (clock.status === "in_progress" && sectionIndex === clock.sectionIndex) {
        clock = submit(drawn, clock, Date.now(), false);
        onChange();
      }
      return view();
    },
    skip: () => {
      catchUp();
      if (clock.status !== "in_progress") return;
      clock = last() ? submit(drawn, clock, Date.now(), false) : nextSection(drawn, clock, Date.now());
    },
    isLast: last,
    outcome: () =>
      clock.status === "submitted"
        ? { grade: gradeAttempt(drawn, answers), usedMs: (clock.submittedAt ?? Date.now()) - clock.startedAt }
        : null,
  };
}
