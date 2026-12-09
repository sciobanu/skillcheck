import type { Question } from "@skillcheck/engine";

/** One option per line; a leading `*` marks a correct option. */
export function parseOptionLines(text: string): { options: string[]; correctAnswers: string[] } {
  const options: string[] = [];
  const correctAnswers: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const correct = line.startsWith("*");
    const option = (correct ? line.slice(1) : line).trim();
    options.push(option);
    if (correct) correctAnswers.push(option);
  }
  return { options, correctAnswers };
}

export const formatOptionLines = (q: Question): string =>
  q.options.map((o) => (q.correctAnswers.includes(o) ? `* ${o}` : o)).join("\n");
