import { assessmentSummary, validateAssessment, type AssessmentFile } from "@skillcheck/engine";
import { useMutation } from "@tanstack/react-query";
import { Alert, Badge, Box, Button, Group, List, Loader, Paper, Stack, Text, ThemeIcon, VisuallyHidden } from "@mantine/core";
import { Dropzone } from "@mantine/dropzone";
import "@mantine/dropzone/styles.layer.css";
import { useRef, useState, type ReactNode } from "react";
import { drawSvg, svgDataUrl } from "../../ui/svgDataUrl";
import { Link } from "react-router-dom";
import { ApiError, uploadAssessment, type ProjectDetail } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import "./upload.css";

const MAX_BYTES = 200 * 1024;
const SHOWN = 10;
/** Each step stays on screen at least this long, so the check reads as steps instead of a flash. */
export const STEP_MS = 200;
/** Each drawing stays in the preview at least this long, so the drawings show one after the other. */
export const DRAW_MS = 100;

const readText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The first ten of a file's problems, with a count of the rest. */
function Problems({ errors }: { errors: string[] }) {
  return (
    <>
      <List size="sm" mt={6}>
        {errors.slice(0, SHOWN).map((e, i) => (
          <List.Item key={i}>{e}</List.Item>
        ))}
      </List>
      {errors.length > SHOWN && <Text size="sm" mt={6}>…and {errors.length - SHOWN} more.</Text>}
    </>
  );
}

/** The engine's or the server's messages about a file, the first ten with a count of the rest. */
export function ProblemList({ errors }: { errors: string[] }) {
  return (
    <Alert color="red" role="alert" title="This file can't be used" icon={<Icon name="error" size={18} />}>
      <Problems errors={errors} />
    </Alert>
  );
}

type Problem = { message?: string; errors?: string[] };
type Step = "read" | "check" | "draw" | "save";
const LABELS: Record<Step, string> = {
  read: "Reading the file",
  check: "Checking questions, answers and points",
  draw: "Checking the visuals",
  save: "Saving the assessment",
};
/** The drawing being tried: its picture once drawn, its place in the list and its question. */
type Drawing = { at: number; of: number; question: string; src: string | null };
type Run =
  | { fileName: string; steps: Step[]; state: "working"; step: Step; drawing?: Drawing }
  | { fileName: string; steps: Step[]; state: "ok"; saved: ProjectDetail }
  | { fileName: string; steps: Step[]; state: "fail"; step: Step; problem: Problem };

/** Every SVG drawing in the file, pools included, with its question id. */
const drawingsOf = (a: AssessmentFile) =>
  a.sections.flatMap((s) => s.questions.flatMap((q) => (q.figure?.type === "svg" ? [{ question: q.id, svg: q.figure.svg }] : [])));

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

const HIDDEN = { done: ": done", now: ": in progress", fail: ": failed", todo: "" };

/** The steps, each done, running, failed or still to come. */
function StepList({ run }: { run: Run }) {
  const at = run.state === "ok" ? run.steps.length : run.steps.indexOf(run.step);
  return (
    <Stack component="ol" gap="sm" className="uc-steps">
      {run.steps.map((id, i) => {
        const st = i < at ? "done" : i > at ? "todo" : run.state === "fail" ? "fail" : "now";
        return (
          <li key={id} data-step={st}>
            <Group gap="sm" wrap="nowrap">
              {st === "done" ? (
                <ThemeIcon color="green" variant="light" radius="xl" size={22}><Icon name="check" size={14} /></ThemeIcon>
              ) : st === "fail" ? (
                <ThemeIcon color="red" variant="light" radius="xl" size={22}><Icon name="cancel" size={14} /></ThemeIcon>
              ) : st === "now" ? (
                <Loader size="xs" aria-hidden="true" />
              ) : (
                <span className="uc-dot" aria-hidden="true" />
              )}
              <Text size="sm" fw={st === "now" || st === "fail" ? 500 : undefined} c={st === "fail" ? "red.9" : st === "todo" ? "dimmed" : undefined} component="span">{LABELS[id]}</Text>
              <VisuallyHidden component="span">{HIDDEN[st]}</VisuallyHidden>
            </Group>
          </li>
        );
      })}
    </Stack>
  );
}

/** The round icon on top of the check's dialogs. */
function Hero({ color, children, ring }: { color?: "green" | "red"; children: ReactNode; ring?: boolean }) {
  return (
    <Box pos="relative" w={64} h={64} mx="auto" mb={14}>
      {ring && <Loader size={76} type="oval" aria-hidden="true" pos="absolute" top={-6} left={-6} />}
      <ThemeIcon variant="light" size={64} radius="xl" {...(color ? { color } : {})}>{children}</ThemeIcon>
    </Box>
  );
}

/** The check of an uploaded file: progress while it runs, then the result. */
function UploadCheck({ run, projectId, onClose, onRetry }: { run: Run; projectId: string; onClose: () => void; onRetry: () => void }) {
  if (run.state === "working") {
    return (
      <Dialog
        open
        title="Checking your file"
        className="uc"
        size={480}
        dismissible={false}
        onClose={() => undefined}
        lead={<Hero ring><Icon name="upload_file" size={30} /></Hero>}
      >
        <Text size="sm" c="dimmed" className="uc-file">{run.fileName}</Text>
        <div role="status" aria-live="polite">
          <StepList run={run} />
        </div>
        {run.drawing && (
          <figure className="uc-draw">
            <Paper className="uc-draw-pic">{run.drawing.src && <img src={run.drawing.src} alt="" />}</Paper>
            <Text component="figcaption" size="xs" c="dimmed">{`Drawing ${run.drawing.at} of ${run.drawing.of} · Question ${run.drawing.question}`}</Text>
          </figure>
        )}
      </Dialog>
    );
  }
  if (run.state === "ok") {
    const a = run.saved.assessment!;
    const s = assessmentSummary(a);
    const visual = a.sections.reduce((n, sec) => n + sec.questions.filter((q) => q.figure).length, 0);
    const facts = [
      plural(s.sectionCount, "section"),
      plural(s.questionCount, "question") + (s.pooled ? " per candidate" : ""),
      plural(s.points, "point"),
      `${s.totalTimeMinutes} min`,
      ...(visual ? [plural(visual, "visual question")] : []),
    ];
    return (
      <Dialog open key="ok" title="Your assessment is ready" className="uc" size={480} onClose={onClose} lead={<Hero color="green"><Icon name="check" size={36} /></Hero>}>
        <Text size="sm" c="dimmed" className="uc-file">{run.fileName}</Text>
        <Paper p="md" mb="md">
          <Text component="b" fw={500} display="block" mb="xs">{a.title}</Text>
          <Group component="ul" aria-label="Summary" justify="center" gap={6} p={0} m={0} className="uc-list">
            {facts.map((f) => (
              <li key={f}>
                <Badge color="gray" tt="none">{f}</Badge>
              </li>
            ))}
          </Group>
        </Paper>
        <StepList run={run} />
        <Alert color="blue" role="note" mt="md" ta="left" icon={<Icon name="visibility" size={18} />}>
          <b>Review it as a candidate before you share it.</b> Take the test in Preview and check every question, its answers
          and any chart or drawing. The file was checked for format, not for content.
        </Alert>
        <Group justify="center" gap="xs" mt="lg">
          <Button variant="default" type="button" onClick={onClose}>Later</Button>
          <Button component={Link} autoFocus data-autofocus to={`/app/projects/${encodeURIComponent(projectId)}/preview`} leftSection={<Icon name="visibility" size={18} />}>
            Preview test
          </Button>
        </Group>
      </Dialog>
    );
  }
  const p = run.problem;
  return (
    <Dialog open key="fail" title="This file can't be used" className="uc" size={480} onClose={onClose} lead={<Hero color="red"><Icon name="error" size={36} /></Hero>}>
      <Text size="sm" c="dimmed" className="uc-file">{run.fileName}</Text>
      <StepList run={run} />
      <Alert color="red" role="alert" my="md" ta="left">
        {p.message && <Text size="sm">{p.message}</Text>}
        {p.errors && (
          <>
            <Text component="b" fw={500} display="block" mt={p.message ? "xs" : 0}>{plural(p.errors.length, "problem")} to fix</Text>
            <Problems errors={p.errors} />
          </>
        )}
      </Alert>
      <Text size="sm" c="dimmed">Fix the file, or ask the AI assistant to fix these problems, then upload it again.</Text>
      <Group justify="center" gap="xs" mt="lg">
        <Button variant="default" type="button" onClick={onClose}>Close</Button>
        <Button type="button" autoFocus data-autofocus leftSection={<Icon name="upload_file" size={18} />} onClick={onRetry}>
          Choose another file
        </Button>
      </Group>
    </Dialog>
  );
}

export function UploadZone({
  projectId,
  replacing,
  onUploaded,
}: {
  projectId: string;
  replacing: boolean;
  onUploaded: (saved: ProjectDetail, message: string) => void;
}) {
  const open = useRef<() => void>(null);
  const [run, setRun] = useState<Run | null>(null);

  const upload = useMutation({
    mutationFn: (b: { fileName: string; assessment: unknown }) => uploadAssessment(projectId, b),
  });

  const read = async (file: File | undefined) => {
    if (!file) return;
    const fileName = file.name;
    let steps: Step[] = ["read", "check", "save"];
    const fail = (step: Step, problem: Problem) => setRun({ fileName, steps, state: "fail", step, problem });
    setRun({ fileName, steps, state: "working", step: "read" });
    const [, text] = await Promise.all([pause(STEP_MS), file.size > MAX_BYTES ? null : readText(file).catch(() => null)]);
    if (file.size > MAX_BYTES) return fail("read", { message: "This file is too large. The limit is 200 KB." });
    if (text === null) return fail("read", { message: "This file could not be read. Try again." });
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return fail("read", { message: `This file is not valid JSON. ${e instanceof Error ? e.message : ""}`.trim() });
    }

    setRun({ fileName, steps, state: "working", step: "check" });
    await pause(STEP_MS);
    const result = validateAssessment(parsed);
    if (!result.ok) return fail("check", { errors: result.errors });

    // Every drawing is drawn here, one after the other, as the browser would show it: a file with a drawing
    // that can't be drawn is refused, since candidates and the PDF report couldn't show it either.
    const drawings = drawingsOf(parsed as AssessmentFile);
    if (drawings.length) {
      steps = ["read", "check", "draw", "save"];
      const broken: string[] = [];
      for (const [i, d] of drawings.entries()) {
        const drawing = { at: i + 1, of: drawings.length, question: d.question };
        setRun({ fileName, steps, state: "working", step: "draw", drawing: { ...drawing, src: null } });
        const png = await drawSvg(d.svg);
        if (!png) broken.push(`Question ${d.question}: the drawing can't be shown.`);
        else setRun({ fileName, steps, state: "working", step: "draw", drawing: { ...drawing, src: svgDataUrl(d.svg) } });
        await Promise.all([nextFrame(), pause(DRAW_MS)]);
      }
      if (broken.length) {
        return fail("draw", {
          message: "This test is not compatible with Vettora: some drawings can't be shown on this platform.",
          errors: broken,
        });
      }
    }

    setRun({ fileName, steps, state: "working", step: "save" });
    try {
      const [saved] = await Promise.all([upload.mutateAsync({ fileName, assessment: parsed }), pause(STEP_MS)]);
      setRun({ fileName, steps, state: "ok", saved });
      const n = saved.assessment ? assessmentSummary(saved.assessment).questionCount : 0;
      onUploaded(saved, `Uploaded “${saved.assessment?.title ?? ""}”: ${plural(n, "question")}`);
    } catch (e) {
      fail("save", e instanceof ApiError && e.errors?.length ? { errors: e.errors } : { message: e instanceof Error ? e.message : String(e) });
    }
  };

  const working = run?.state === "working";

  return (
    <>
      {run && (
        <UploadCheck
          run={run}
          projectId={projectId}
          onClose={() => setRun(null)}
          onRetry={() => {
            setRun(null);
            open.current?.();
          }}
        />
      )}
      <Box id="upload-assessment">
        {/* A file that is too big or not .json is "rejected" here; read() says why, in the same words as for any file. */}
        <Dropzone
          openRef={open}
          accept={{ "application/json": [".json"] }}
          maxSize={MAX_BYTES}
          multiple={false}
          activateOnClick={false}
          activateOnKeyboard={false}
          disabled={working}
          p="xl"
          onDrop={(files) => void read(files[0])}
          onReject={(rejected) => void read(rejected[0]?.file)}
        >
          <Stack align="center" gap="xs" ta="center">
            <ThemeIcon variant="transparent" size={40}>
              <Icon name="upload_file" size={40} />
            </ThemeIcon>
            <Text fw={500}>{replacing ? "Replace the assessment" : "Upload the assessment"}</Text>
            <Text size="sm" c="dimmed" maw={520}>
              Drop a .json file here or choose one: sections with questions, options, correct answers, points and time limits.
            </Text>
            <Button variant="light" disabled={working} onClick={() => open.current?.()}>
              Choose file
            </Button>
          </Stack>
        </Dropzone>
      </Box>
    </>
  );
}
