import type { AssessmentFile, CandidateField, Question, Section } from './types.js';

/** What a candidate's browser may receive for one question: no answer keys or points. */
export type PublicQuestion = Pick<Question, 'id' | 'title' | 'code' | 'type' | 'required' | 'options' | 'figure'>;

/** One drawn section as the candidate sees it. `index` is 0-based; `count` is the number of sections. */
export interface PublicSection {
  index: number;
  count: number;
  id: string;
  title: string;
  description?: string;
  timeLimitMinutes?: number;
  questions: PublicQuestion[];
}

/** The pre-test overview. Question counts reflect pools, not the full pool sizes. */
export interface PublicIntro {
  title: string;
  description?: string;
  totalTimeMinutes: number;
  candidateFields: CandidateField[];
  sections: { title: string; questionCount: number; timeLimitMinutes?: number }[];
}

function publicQuestion(q: Question): PublicQuestion {
  const out: PublicQuestion = { id: q.id, title: q.title, type: q.type, options: [...q.options] };
  if (q.code !== undefined) out.code = q.code;
  if (q.figure !== undefined) out.figure = structuredClone(q.figure);
  if (q.required !== undefined) out.required = q.required;
  return out;
}

/** Candidate view of one section of a drawn attempt. Builds new objects from an allow-list of fields. */
export function publicSection(drawn: AssessmentFile, index: number): PublicSection {
  const s = drawn.sections[index];
  if (!s) throw new RangeError(`no section at index ${index}`);
  const out: PublicSection = {
    index,
    count: drawn.sections.length,
    id: s.id,
    title: s.title,
    questions: s.questions.map(publicQuestion),
  };
  if (s.description !== undefined) out.description = s.description;
  if (s.timeLimitMinutes !== undefined) out.timeLimitMinutes = s.timeLimitMinutes;
  return out;
}

function questionCount(s: Section): number {
  return s.pickQuestions && s.pickQuestions < s.questions.length ? s.pickQuestions : s.questions.length;
}

/** Candidate intro for the undrawn file; section counts are the questions a candidate will get. */
export function publicIntro(file: AssessmentFile): PublicIntro {
  const out: PublicIntro = {
    title: file.title,
    totalTimeMinutes: file.totalTimeMinutes,
    candidateFields: (file.candidateFields ?? []).map(f => {
      const c: CandidateField = { title: f.title, type: f.type };
      if (f.required !== undefined) c.required = f.required;
      return c;
    }),
    sections: file.sections.map(s => {
      const sec: { title: string; questionCount: number; timeLimitMinutes?: number } = {
        title: s.title,
        questionCount: questionCount(s),
      };
      if (s.timeLimitMinutes !== undefined) sec.timeLimitMinutes = s.timeLimitMinutes;
      return sec;
    }),
  };
  if (file.description !== undefined) out.description = file.description;
  return out;
}
