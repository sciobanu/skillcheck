import { assessmentSummary, candidateMaxPoints, sectionCandidatePoints, type Question, preformatted } from "@skillcheck/engine";
import type { ProjectDetail } from "../../api";
import { downloadAssessment } from "./download";
import { Icon } from "../../ui/Icon";
import { Figure } from "../../ui/Figure";

type WithFile = ProjectDetail & { assessment: NonNullable<ProjectDetail["assessment"]> };

const when = (t: number) =>
  new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** "Uploaded by Ana at 12 Dec 2026, 09:41" (no seconds); without the name for files from before it was recorded. */
export const uploadedLine = (p: Pick<ProjectDetail, "uploadedAt" | "uploadedBy">): string =>
  p.uploadedAt === null ? "" : p.uploadedBy ? `Uploaded by ${p.uploadedBy} at ${when(p.uploadedAt)}` : `Uploaded at ${when(p.uploadedAt)}`;

function thresholds(file: WithFile["assessment"]): string[] {
  const h = file.hrOnly;
  if (!h) return [];
  const lines: string[] = [];
  if (h.provisionalMinimumTotal !== undefined)
    lines.push(`Minimum total: ${h.provisionalMinimumTotal} of ${candidateMaxPoints(file)} points`);
  for (const [id, min] of Object.entries(h.minimumSectionPoints ?? {})) lines.push(`Section ${id}: at least ${min} points`);
  if (h.requiredCorrectQuestionIds?.length) lines.push(`Must be correct: ${h.requiredCorrectQuestionIds.join(", ")}`);
  const c = h.concentrationComparison;
  if (c) lines.push(`Concentration: warn when ${c.late} scores ${c.warningDeclinePoints} percentage points below ${c.early}`);
  return lines;
}

export function AssessmentView({ project, onEdit }: { project: WithFile; onEdit?: ((question: Question) => void) | undefined }) {
  const file = project.assessment;
  const summary = assessmentSummary(file);
  const lines = thresholds(file);

  return (
    <>
      <div className="card">
        <div className="ph tight">
          <h2>{file.title}</h2>
          <button className="btn outlined" type="button" onClick={() => downloadAssessment(file)}>
            <Icon name="download" />Download JSON
          </button>
        </div>
        {file.description && <p className="muted pre">{file.description}</p>}
        <div className="chips">
          {file.shuffleQuestions && <span className="chip"><Icon name="shuffle" />Questions shuffled</span>}
          {file.shuffleOptions && <span className="chip"><Icon name="shuffle" />Options shuffled</span>}
          {summary.pooled && <span className="chip"><Icon name="casino" />Random question pools</span>}
        </div>
        <div className="kv">
          <div><small>Time limit</small><b>{file.totalTimeMinutes} min</b></div>
          <div>
            <small>Questions per candidate</small>
            <b>{summary.questionCount}</b>
            {summary.pooled && <span className="muted">from {summary.fileQuestionCount} in the file</span>}
          </div>
          <div><small>Points per candidate</small><b>{summary.points}</b></div>
          <div>
            <small>File</small>
            <b>{project.fileName ?? "—"}</b>
            {project.uploadedAt !== null && (
              <span className="muted uploaded-by"><Icon name="person" size={15} />{uploadedLine(project)}</span>
            )}
          </div>
        </div>
        <table className="dt stack">
          <thead>
            <tr><th>Section</th><th className="n">Questions</th><th className="n">Points</th><th className="n">Time limit</th></tr>
          </thead>
          <tbody>
            {file.sections.map((s) => (
              <tr key={s.id}>
                <td><b>{s.id}</b> · {s.title}</td>
                <td className="n" data-l="Questions">
                  {s.pickQuestions && s.pickQuestions < s.questions.length ? `${s.pickQuestions} of ${s.questions.length}` : s.questions.length}
                </td>
                <td className="n" data-l="Points">{sectionCandidatePoints(s)}</td>
                <td className="n" data-l="Time limit">{s.timeLimitMinutes ? `${s.timeLimitMinutes} min` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lines.length > 0 && (
          <>
            <h3>Thresholds (not shown to candidates)</h3>
            <ul className="checks">
              {lines.map((l) => (
                <li key={l} className="c-info"><Icon name="info" />{l}</li>
              ))}
            </ul>
            {file.hrOnly?.limitations && <p className="muted small">{file.hrOnly.limitations}</p>}
          </>
        )}
      </div>

      <details className="card">
        <summary>Questions and answers<span className="muted small">Edit any question here</span></summary>
        {file.sections.map((s) => (
          <section key={s.id}>
            <h3>{s.id} · {s.title}</h3>
            {s.description && <p className="muted small pre">{s.description}</p>}
            <ol className="qa">
              {s.questions.map((q) => (
                <li key={q.id}>
                  <div className="qh">
                    <span className="qid">{q.id} · {q.type === "CHECKBOX" ? "Select all" : "Single choice"} · {q.points} pts</span>
                    {onEdit && (
                      <button className="btn text push" type="button" onClick={() => onEdit(q)}>
                        <Icon name="edit" />Edit
                      </button>
                    )}
                  </div>
                  <p className="pre">{q.title}</p>
                  {q.code && <pre className="code">{preformatted(q.code)}</pre>}
                  {q.figure && <Figure figure={q.figure} />}
                  <ul className="opts">
                    {q.options.map((o) => (
                      <li key={o} className={q.correctAnswers.includes(o) ? "right" : undefined}>
                        {o}
                        {q.correctAnswers.includes(o) && <span className="vh"> (correct)</span>}
                      </li>
                    ))}
                  </ul>
                  {q.answerExplanation && <p className="muted small">{q.answerExplanation}</p>}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </details>
    </>
  );
}
