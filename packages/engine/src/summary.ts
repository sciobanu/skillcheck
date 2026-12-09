import { candidateMaxPoints } from './points.js';
import type { AssessmentFile } from './types.js';

export interface AssessmentSummary {
  title: string;
  sectionCount: number;
  /** Questions one candidate gets. */
  questionCount: number;
  /** Every question in the file. */
  fileQuestionCount: number;
  points: number;
  totalTimeMinutes: number;
  pooled: boolean;
}

export function assessmentSummary(f: AssessmentFile): AssessmentSummary {
  let questionCount = 0;
  let fileQuestionCount = 0;
  let pooled = false;
  for (const s of f.sections) {
    const n = s.questions.length;
    fileQuestionCount += n;
    if (s.pickQuestions !== undefined && s.pickQuestions < n) {
      questionCount += s.pickQuestions;
      pooled = true;
    } else {
      questionCount += n;
    }
  }
  return {
    title: f.title,
    sectionCount: f.sections.length,
    questionCount,
    fileQuestionCount,
    points: candidateMaxPoints(f),
    totalTimeMinutes: f.totalTimeMinutes,
    pooled,
  };
}
