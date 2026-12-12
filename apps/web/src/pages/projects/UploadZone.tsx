import { assessmentSummary, validateAssessment, type AssessmentFile } from "@skillcheck/engine";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState, type DragEvent } from "react";
import { drawSvg, svgDataUrl } from "../../ui/svgDataUrl";
import { Link } from "react-router-dom";
import { ApiError, uploadAssessment, type ProjectDetail } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";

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
      <ul>
        {errors.slice(0, SHOWN).map((e, i) => (
          <li key={i}>{e}</li>
        ))}
      </ul>
      {errors.length > SHOWN && <p className="small">…and {errors.length - SHOWN} more.</p>}
    </>
  );
}

/** The engine's or the server's messages about a file, the first ten with a count of the rest. */
export function ProblemList({ errors }: { errors: string[] }) {
  return (
    <div className="alert" role="alert">
      <Icon name="error" />
      <div>
        <b>This file can't be used</b>
        <Problems errors={errors} />
      </div>
    </div>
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

/** The steps, each done, running, failed or still to come. */
function StepList({ run }: { run: Run }) {
  const at = run.state === "ok" ? run.steps.length : run.steps.indexOf(run.step);
  return (
    <ol className="uc-steps">
      {run.steps.map((id, i) => {
        const s = { id, label: LABELS[id] };
        const st = i < at ? "done" : i > at ? "todo" : run.state === "fail" ? "fail" : "now";
        return (
          <li key={s.id} className={`uc-step ${st}`}>
            {st === "done" ? (
              <Icon name="check_circle" />
            ) : st === "fail" ? (
              <Icon name="cancel" />
            ) : st === "now" ? (
              <span className="uc-spin s" aria-hidden="true" />
            ) : (
              <span className="uc-dot" aria-hidden="true" />
            )}
            <span>{s.label}</span>
            <span className="visually-hidden">{{ done: ": done", now: ": in progress", fail: ": failed", todo: "" }[st]}</span>
          </li>
        );
      })}
    </ol>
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
        lead={
          <div className="uc-hero">
            <span className="uc-spin l" aria-hidden="true" />
            <Icon name="upload_file" />
          </div>
        }
      >
        <p className="uc-file muted">{run.fileName}</p>
        <div role="status" aria-live="polite">
          <StepList run={run} />
        </div>
        {run.drawing && (
          <figure className="uc-draw">
            <div className="uc-draw-pic">{run.drawing.src && <img src={run.drawing.src} alt="" />}</div>
            <figcaption className="small muted">{`Drawing ${run.drawing.at} of ${run.drawing.of} · Question ${run.drawing.question}`}</figcaption>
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
      <Dialog open title="Your assessment is ready" className="uc ok" size={480} onClose={onClose} lead={<div className="uc-hero ok"><Icon name="check" /></div>}>
        <p className="uc-file muted">{run.fileName}</p>
        <div className="uc-card">
          <b>{a.title}</b>
          <ul className="uc-facts" aria-label="Summary">
            {facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
        <StepList run={run} />
        <div className="uc-tip">
          <Icon name="visibility" />
          <p>
            <b>Review it as a candidate before you share it.</b> Take the test in Preview and check every question, its answers
            and any chart or drawing. The file was checked for format, not for content.
          </p>
        </div>
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>Later</button>
          <Link className="btn filled" autoFocus to={`/app/projects/${encodeURIComponent(projectId)}/preview`}>
            <Icon name="visibility" />Preview test
          </Link>
        </div>
      </Dialog>
    );
  }
  const p = run.problem;
  return (
    <Dialog open title="This file can't be used" className="uc fail" size={480} onClose={onClose} lead={<div className="uc-hero fail"><Icon name="error" /></div>}>
      <p className="uc-file muted">{run.fileName}</p>
      <StepList run={run} />
      <div className="uc-problems" role="alert">
        {p.message && <p>{p.message}</p>}
        {p.errors && (
          <>
            <b>{plural(p.errors.length, "problem")} to fix</b>
            <Problems errors={p.errors} />
          </>
        )}
      </div>
      <p className="small muted">Fix the file, or ask the AI assistant to fix these problems, then upload it again.</p>
      <div className="dlg-act">
        <button className="btn text" type="button" onClick={onClose}>Close</button>
        <button className="btn filled" type="button" autoFocus onClick={onRetry}>
          <Icon name="upload_file" />Choose another file
        </button>
      </div>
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
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [run, setRun] = useState<Run | null>(null);

  const upload = useMutation({
    mutationFn: (b: { fileName: string; assessment: unknown }) => uploadAssessment(projectId, b),
  });

  const read = async (file: File | undefined) => {
    if (input.current) input.current.value = "";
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

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void read(e.dataTransfer.files[0]);
  };

  return (
    <>
      {run && (
        <UploadCheck
          run={run}
          projectId={projectId}
          onClose={() => setRun(null)}
          onRetry={() => {
            setRun(null);
            input.current?.click();
          }}
        />
      )}
      <div
        id="upload-assessment"
        className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => void read(e.target.files?.[0])}
        />
        <Icon name="upload_file" />
        <b>{replacing ? "Replace the assessment" : "Upload the assessment"}</b>
        <span className="muted">
          Drop a .json file here or choose one: sections with questions, options, correct answers, points and time limits.
        </span>
        <button className="btn tonal" type="button" disabled={run?.state === "working"} onClick={() => input.current?.click()}>
          Choose file
        </button>
      </div>
    </>
  );
}
