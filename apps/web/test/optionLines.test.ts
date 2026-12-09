import type { Question } from "@skillcheck/engine";
import { expect, it } from "vitest";
import { slug } from "../src/pages/projects/download";
import { formatOptionLines, parseOptionLines } from "../src/pages/projects/optionLines";

it("parses option lines and marks correct ones with *", () => {
  expect(parseOptionLines("*Yes\n No \n\n* Maybe")).toEqual({
    options: ["Yes", "No", "Maybe"],
    correctAnswers: ["Yes", "Maybe"],
  });
});

it("round-trips a question", () => {
  const q: Question = { id: "A1", title: "t", type: "CHECKBOX", options: ["a", "b", "c"], correctAnswers: ["a", "c"], points: 1 };
  expect(formatOptionLines(q)).toBe("* a\nb\n* c");
  expect(parseOptionLines(formatOptionLines(q))).toEqual({ options: q.options, correctAnswers: q.correctAnswers });
});

it("slugs titles", () => {
  expect(slug("Évaluation – Backend Dev!")).toBe("evaluation-backend-dev");
  expect(slug("!!!")).toBe("");
});
