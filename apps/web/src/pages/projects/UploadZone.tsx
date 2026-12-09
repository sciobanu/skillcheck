import { assessmentSummary, validateAssessment } from "@skillcheck/engine";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState, type DragEvent } from "react";
import { ApiError, uploadAssessment, type ProjectDetail } from "../../api";

const MAX_BYTES = 1_048_576;
const SHOWN = 10;

const readText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The engine's or the server's messages about a file, the first ten with a count of the rest. */
export function ProblemList({ errors }: { errors: string[] }) {
  return (
    <div className="alert" role="alert">
      <span className="ms" aria-hidden="true">error</span>
      <div>
        <b>This file can't be used</b>
        <ul>
          {errors.slice(0, SHOWN).map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
        {errors.length > SHOWN && <p className="small">…and {errors.length - SHOWN} more.</p>}
      </div>
    </div>
  );
}

type Problem = { errors: string[] } | { message: string };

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
  const [problem, setProblem] = useState<Problem>();

  const upload = useMutation({
    mutationFn: (b: { fileName: string; assessment: unknown }) => uploadAssessment(projectId, b),
    onSuccess: (saved) => {
      setProblem(undefined);
      const n = saved.assessment ? assessmentSummary(saved.assessment).questionCount : 0;
      onUploaded(saved, `Uploaded “${saved.assessment?.title ?? ""}”: ${plural(n, "question")}`);
    },
    onError: (e) =>
      setProblem(e instanceof ApiError && e.errors?.length ? { errors: e.errors } : { message: e.message }),
  });

  const read = async (file: File | undefined) => {
    if (input.current) input.current.value = "";
    if (!file) return;
    if (file.size > MAX_BYTES) return setProblem({ message: "This file is too large. The limit is 1 MB." });
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readText(file));
    } catch (e) {
      return setProblem({ message: `This file is not valid JSON. ${e instanceof Error ? e.message : ""}`.trim() });
    }
    const result = validateAssessment(parsed);
    if (!result.ok) return setProblem({ errors: result.errors });
    setProblem(undefined);
    upload.mutate({ fileName: file.name, assessment: parsed });
  };

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void read(e.dataTransfer.files[0]);
  };

  return (
    <>
      {problem && ("errors" in problem ? <ProblemList errors={problem.errors} /> : <p className="alert" role="alert">{problem.message}</p>)}
      <div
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
        <span className="ms" aria-hidden="true">upload_file</span>
        <b>{replacing ? "Replace the assessment" : "Upload the assessment"}</b>
        <span className="muted">
          Drop a .json file here or choose one: sections with questions, options, correct answers, points and time limits.
        </span>
        <button className="btn tonal" type="button" disabled={upload.isPending} onClick={() => input.current?.click()}>
          Choose file
        </button>
      </div>
    </>
  );
}
