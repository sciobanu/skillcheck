import type { Figure } from './figure.js';

export type QuestionType = 'RADIO' | 'CHECKBOX';

export interface Question {
  id: string;
  title: string;
  code?: string;
  type: QuestionType;
  required?: boolean;
  options: string[];
  correctAnswers: string[];
  points: number;
  answerExplanation?: string;
  figure?: Figure;
}

export interface Section {
  id: string;
  title: string;
  description?: string;
  timeLimitMinutes?: number;
  pickQuestions?: number;
  questions: Question[];
}

export interface CandidateField {
  title: string;
  type: 'TEXT';
  required?: boolean;
}

export interface ConcentrationComparison {
  early: string;
  late: string;
  warningDeclinePoints: number;
}

export interface HrOnly {
  provisionalMinimumTotal?: number;
  minimumSectionPoints?: Record<string, number>;
  requiredCorrectQuestionIds?: string[];
  concentrationComparison?: ConcentrationComparison;
  limitations?: string;
}

export interface AssessmentFile {
  schemaVersion?: string;
  title: string;
  description?: string;
  isQuiz?: boolean;
  releaseGrades?: string;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  totalTimeMinutes: number;
  totalPoints?: number;
  candidateFields?: CandidateField[];
  sections: Section[];
  hrOnly?: HrOnly;
}
