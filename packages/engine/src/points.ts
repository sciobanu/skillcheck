import type { AssessmentFile, Section } from './types.js';

/** Points one candidate can earn in a section: a pooled section counts only the drawn questions. */
export function sectionCandidatePoints(s: Section): number {
  const first = s.questions[0];
  if (s.pickQuestions && s.pickQuestions < s.questions.length && first) return first.points * s.pickQuestions;
  return s.questions.reduce((t, q) => t + q.points, 0);
}

export function candidateMaxPoints(f: AssessmentFile): number {
  return f.sections.reduce((t, s) => t + sectionCandidatePoints(s), 0);
}
