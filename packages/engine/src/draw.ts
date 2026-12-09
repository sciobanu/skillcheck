import type { AssessmentFile, Question } from './types.js';

/** In-place Fisher-Yates shuffle, as the prototype's `shuffle`. */
function shuffle<T>(a: T[], rng: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

/**
 * Draws one attempt: pooled sections keep `pickQuestions` questions (file order),
 * then shuffleQuestions, then shuffleOptions. Returns a new object; `file` is not mutated.
 */
export function drawAssessment(file: AssessmentFile, rng: () => number): AssessmentFile {
  const draw = structuredClone(file);
  for (const s of draw.sections) {
    if (s.pickQuestions && s.pickQuestions < s.questions.length) {
      const pool = s.questions;
      const keep = shuffle(pool.map((_, i) => i), rng)
        .slice(0, s.pickQuestions)
        .sort((x, y) => x - y);
      s.questions = keep.map(i => pool[i] as Question);
    }
    if (draw.shuffleQuestions) shuffle(s.questions, rng);
    if (draw.shuffleOptions) for (const q of s.questions) shuffle(q.options, rng);
  }
  return draw;
}
