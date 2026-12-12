import { Button, Group, NumberInput, SegmentedControl, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { candidateMaxPoints, validateAssessment, type AssessmentFile, type Question } from "@skillcheck/engine";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { ApiError, editQuestion, type ProjectDetail, type QuestionEdit } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";
import { formatOptionLines, parseOptionLines } from "./optionLines";
import { ProblemList } from "./UploadZone";
import { Icon } from "../../ui/Icon";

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
  const [points, setPoints] = useState<string | number>(String(question.points));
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
    if (String(points).trim() === "" || !Number.isInteger(pts) || pts < 0) return setMessage("Points must be a whole number, 0 or more.");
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
        <Stack gap="md">
          <Text size="sm" c="dimmed">{sectionLabel}. Changes apply to attempts that start after you save. Attempts already started or submitted keep the version they started with and are not re-scored.</Text>
          <Textarea label="Question" autosize minRows={4} value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea
            label="Code (optional, shown in a monospace block with its indentation)"
            autosize
            minRows={5}
            spellCheck={false}
            styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Stack gap={4}>
            <Text id="question-type" size="sm" fw={500}>Type</Text>
            <SegmentedControl
              aria-labelledby="question-type"
              value={type}
              onChange={(v) => setType(v as Question["type"])}
              data={[
                { value: "RADIO", label: <Group gap={6} wrap="nowrap" justify="center"><Icon name="radio_button_checked" size={18} />Single choice</Group> },
                { value: "CHECKBOX", label: <Group gap={6} wrap="nowrap" justify="center"><Icon name="check_box" size={18} />Select all that apply</Group> },
              ]}
            />
          </Stack>
          <Textarea
            label="Options, one per line. Start the correct ones with *"
            autosize
            minRows={5}
            spellCheck={false}
            styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
            value={lines}
            onChange={(e) => setLines(e.target.value)}
          />
          <Group align="flex-start" gap="md" grow preventGrowOverflow={false}>
            <NumberInput label="Points" min={0} step={1} allowDecimal={false} value={points} onChange={setPoints} style={{ flex: "0 0 140px" }} />
            <TextInput label="Explanation for reviewers" value={explanation} onChange={(e) => setExplanation(e.target.value)} />
          </Group>
          <FormError message={message} />
          {errors && <ProblemList errors={errors} />}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" type="button" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>Save question</Button>
          </Group>
        </Stack>
      </form>
    </Dialog>
  );
}
