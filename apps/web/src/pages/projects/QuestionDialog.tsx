import { candidateMaxPoints, validateAssessment, type AssessmentFile, type Question } from "@skillcheck/engine";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { ApiError, editQuestion, type ProjectDetail, type QuestionEdit } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";
import { formatOptionLines, parseOptionLines } from "./optionLines";
import { ProblemList } from "./UploadZone";

/** The file as the server will build it from the edit. */
function applyEdit(file: AssessmentFile, id: string, edit: QuestionEdit): AssessmentFile {
  const next = structuredClone(file);
  for (const section of next.sections) {
    const q = section.questions.find((x) => x.id === id);
    if (!q) continue;
    q.title = edit.title;
    q.type = edit.type;
    q.options = edit.options;
    q.correctAnswers = edit.correctAnswers;
    q.points = edit.points;
    if (edit.code?.trim()) q.code = edit.code;
    else delete q.code;
    if (edit.answerExplanation?.trim()) q.answerExplanation = edit.answerExplanation;
    else delete q.answerExplanation;
  }
  if (next.totalPoints !== undefined) next.totalPoints = candidateMaxPoints(next);
  return next;
}

/** Edits one question of the project's file. Mounted only while open. */
export function QuestionDialog({
  project,
  question,
  sectionLabel,
  onClose,
  onSaved,
}: {
  project: ProjectDetail & { assessment: AssessmentFile };
  question: Question;
  sectionLabel: string;
  onClose: () => void;
  onSaved: (saved: ProjectDetail) => void;
}) {
  const [title, setTitle] = useState(question.title);
  const [code, setCode] = useState(question.code ?? "");
  const [type, setType] = useState<Question["type"]>(question.type);
  const [lines, setLines] = useState(formatOptionLines(question));
  const [points, setPoints] = useState(String(question.points));
  const [explanation, setExplanation] = useState(question.answerExplanation ?? "");
  const [message, setMessage] = useState<string>();
  const [errors, setErrors] = useState<string[]>();

  const save = useMutation({
    mutationFn: (edit: QuestionEdit) => editQuestion(project.id, question.id, edit),
    onSuccess: onSaved,
    onError: (e) => {
      if (e instanceof ApiError && e.errors?.length) setErrors(e.errors);
      else setMessage(e.message);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setMessage(undefined);
    setErrors(undefined);
    const { options, correctAnswers } = parseOptionLines(lines);
    if (correctAnswers.length === 0) return setMessage("Mark at least one correct option with * at the start of its line.");
    const pts = Number(points);
    if (points.trim() === "" || !Number.isInteger(pts) || pts < 0) return setMessage("Points must be a whole number, 0 or more.");
    const edit: QuestionEdit = { title: title.trim(), type, options, correctAnswers, points: pts };
    if (code.trim()) edit.code = code.replace(/\s+$/, "");
    if (explanation.trim()) edit.answerExplanation = explanation.trim();
    const check = validateAssessment(applyEdit(project.assessment, question.id, edit));
    if (!check.ok) return setErrors(check.errors);
    save.mutate(edit);
  };

  return (
    <Dialog open title={`Edit question ${question.id}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <p className="muted small">{sectionLabel}. Changes apply to attempts that start after you save. Attempts already started or submitted keep the version they started with and are not re-scored.</p>
        <label className="tf">
          <span>Question</span>
          <textarea rows={4} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="tf">
          <span>Code (optional, shown in a monospace block with its indentation)</span>
          <textarea className="mono" rows={5} spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <div className="tf" role="radiogroup" aria-label="Type">
          <span>Type</span>
          <div className="seg">
            <label>
              <input type="radio" name="type" checked={type === "RADIO"} onChange={() => setType("RADIO")} />
              <span><span className="ms" aria-hidden="true">radio_button_checked</span>Single choice</span>
            </label>
            <label>
              <input type="radio" name="type" checked={type === "CHECKBOX"} onChange={() => setType("CHECKBOX")} />
              <span><span className="ms" aria-hidden="true">check_box</span>Select all that apply</span>
            </label>
          </div>
        </div>
        <label className="tf">
          <span>Options, one per line. Start the correct ones with *</span>
          <textarea className="mono" rows={5} spellCheck={false} value={lines} onChange={(e) => setLines(e.target.value)} />
        </label>
        <div className="row qrow">
          <label className="tf pts-f">
            <span>Points</span>
            <input type="number" min={0} step={1} value={points} onChange={(e) => setPoints(e.target.value)} />
          </label>
          <label className="tf grow">
            <span>Explanation for reviewers</span>
            <input value={explanation} onChange={(e) => setExplanation(e.target.value)} />
          </label>
        </div>
        <FormError message={message} />
        {errors && <ProblemList errors={errors} />}
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>Cancel</button>
          <button className="btn filled" type="submit" disabled={save.isPending}>Save question</button>
        </div>
      </form>
    </Dialog>
  );
}
