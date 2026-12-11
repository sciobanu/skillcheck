import { activitySummary, type CheckLevel, preformatted } from "@skillcheck/engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  allowRetake,
  clearReview,
  getEvaluation,
  saveReview,
  type Decision,
  type EvaluationDetail,
  type ReviewView,
} from "../../api";
import { useMe } from "../../shell/useMe";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { dur } from "../take/format";
import { ResultChip } from "./EvaluationsTab";
import { DECISION_CHIP, DECISION_LABEL, activityText, dt, extraTime, percent } from "./labels";
import { Icon, type IconName } from "../../ui/Icon";
import { AttemptTimeline, ResultCharts } from "./Charts";

const CHECK_ICON: Record<CheckLevel, IconName> = { ok: "check_circle", warn: "warning", fail: "cancel", info: "info" };
const EVENT_LABEL = { leave: "Left the page", return: "Came back", copy: "Copied text", paste: "Pasted text" } as const;
const MINUTE = 60_000;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

function DecisionForm({ attemptId, review, onSaved }: { attemptId: string; review: ReviewView | null; onSaved: (r: ReviewView | null, text: string) => void }) {
  const [decision, setDecision] = useState<Decision | null>(review?.decision ?? null);
  const [note, setNote] = useState(review?.note ?? "");
  const [error, setError] = useState("");
  useEffect(() => {
    setDecision(review?.decision ?? null);
    setNote(review?.note ?? "");
  }, [review]);

  const save = useMutation({
    mutationFn: (d: Decision) => saveReview(attemptId, { decision: d, note: note.trim() }),
    onSuccess: (r) => onSaved(r, "Decision saved"),
    onError: (e) => setError(e.message),
  });
  const clear = useMutation({
    mutationFn: () => clearReview(attemptId),
    onSuccess: () => onSaved(null, "Decision cleared"),
    onError: (e) => setError(e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!decision) return setError("Choose Advance, Hold or Reject first.");
    save.mutate(decision);
  };
  const busy = save.isPending || clear.isPending;

  return (
    <form className="card" onSubmit={submit} style={{ marginTop: 12 }}>
      <h2>Your decision</h2>
      <p className="muted small">{review ? `Last saved ${dt(review.decidedAt)} by ${review.decidedBy}.` : "Not decided yet."}</p>
      <div className="seg" role="radiogroup" aria-label="Decision" style={{ margin: "8px 0 14px" }}>
        {(Object.keys(DECISION_LABEL) as Decision[]).map((k) => (
          <label key={k}>
            <input type="radio" name="decision" value={k} checked={decision === k} onChange={() => setDecision(k)} />
            <span><Icon name={DECISION_CHIP[k][1]} />{DECISION_LABEL[k]}</span>
          </label>
        ))}
      </div>
      <label className="tf">
        <span>Notes for the hiring team</span>
        <textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {error && <p className="ferr" role="alert">{error}</p>}
      <div className="row end">
        {review && (
          <button type="button" className="btn text" disabled={busy} onClick={() => clear.mutate()}>Clear decision</button>
        )}
        <button type="submit" className="btn filled" disabled={busy}><Icon name="save" />Save decision</button>
      </div>
    </form>
  );
}

function Activity({ e }: { e: EvaluationDetail & { grade: NonNullable<EvaluationDetail["grade"]> } }) {
  const act = activitySummary(e.events, e.clock.submittedAt ?? e.clock.startedAt);
  const moved = act.leaves || act.copies || act.pastes;
  return (
    <div className="card">
      <h2>Activity during the assessment</h2>
      <p style={{ marginTop: 6 }}>
        {moved ? <><Icon name="visibility_off" /> The candidate {activityText(act)}.</> : <><Icon name="check_circle" /> The candidate stayed on the page the whole time.</>}
      </p>
      {(e.offlineLateAnswers ?? 0) > 0 && (
        <p>
          <Icon name="wifi_off" /> {e.offlineLateAnswers === 1 ? "1 answer was" : `${e.offlineLateAnswers} answers were`} received
          after time, allowed because the candidate's page reported a lost connection.
        </p>
      )}
      <AttemptTimeline e={e} />
      {e.events.length > 0 && (
        <ul className="evlist">
          {e.events.map((ev, i) => {
            const section = e.drawn.sections[ev.s];
            return (
              <li key={i}>
                <time>{dur(ev.t - e.clock.startedAt)}</time>
                <span>{EVENT_LABEL[ev.k]}{section ? ` · section ${section.id}` : ""}</span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted small" style={{ marginTop: 8 }}>
        Candidates are told this is recorded. It is what the candidate's browser reported, so treat it as an indication, not proof. Leaving can have innocent reasons, such as a notification or a dropped connection: ask before drawing conclusions.
      </p>
    </div>
  );
}

function Results({ e }: { e: EvaluationDetail & { grade: NonNullable<EvaluationDetail["grade"]> } }) {
  const g = e.grade;
  const factor = e.clock.timeFactor || 1;
  const byId = new Map(e.drawn.sections.map((s) => [s.id, s]));
  return (
    <>
      {g.checks.length > 0 && (
        <>
          <h2 style={{ marginTop: 24 }}>Thresholds</h2>
          <ul className="checks">
            {g.checks.map((c, i) => (
              <li key={i} className={`c-${c.level}`}><Icon name={CHECK_ICON[c.level]} /><span>{c.text}</span></li>
            ))}
          </ul>
          {e.drawn.hrOnly?.limitations && <p className="muted small">{e.drawn.hrOnly.limitations}</p>}
        </>
      )}
      <Activity e={e} />
      <div className="tbar"><h2>Sections</h2></div>
      <div className="tablewrap">
        <table className="dt stack">
          <thead>
            <tr><th>Section</th><th className="n">Points</th><th className="n">Correct</th><th className="n">Time used</th><th className="n">Time limit</th></tr>
          </thead>
          <tbody>
            {g.sections.map((s) => {
              const limit = byId.get(s.id)?.timeLimitMinutes;
              const used = e.clock.sectionTimes[s.id];
              return (
                <tr key={s.id}>
                  <td><b>{s.id}</b> · {s.title}</td>
                  <td data-l="Points" className="n"><b>{s.points}</b> / {s.max}</td>
                  <td data-l="Correct" className="n">{s.questions.filter((q) => q.correct).length} of {s.questions.length}</td>
                  <td data-l="Time used" className="n">
                    {used === undefined ? "—" : dur(used)}
                    {e.clock.timedOut.includes(s.id) && <> <span className="chip warn s">time out</span></>}
                  </td>
                  <td data-l="Time limit" className="n">{limit ? dur(limit * MINUTE * factor) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="tbar"><h2>Answers</h2></div>
      {g.sections.map((s) => {
        const questions = new Map(byId.get(s.id)?.questions.map((q) => [q.id, q]));
        return (
          <details key={s.id} className="card">
            <summary><b>{s.id} · {s.title}</b><span className="muted">{s.points} / {s.max} pts</span></summary>
            <ol className="qa">
              {s.questions.map((r) => {
                const q = questions.get(r.id);
                const time = e.qtimes[r.id];
                return (
                  <li key={r.id} className={r.correct ? "ok" : "bad"}>
                    <div className="qh">
                      <Icon name={r.correct ? "check_circle" : "cancel"} />
                      <span className="vh">{r.correct ? "Correct" : "Incorrect"}</span>
                      <span className="qid">{r.id}</span>
                      {e.flags.includes(r.id) && <span className="chip ter s"><Icon name="flag" />Flagged</span>}
                      {time !== undefined && <span className="muted small">time on question {dur(time)}</span>}
                      <span className="pts">{r.points} / {r.max}</span>
                    </div>
                    {q && <p className="pre">{q.title}</p>}
                    {q?.code && <pre className="code">{preformatted(q.code)}</pre>}
                    <p><small>Answer</small> {r.given.length ? r.given.join("; ") : <i className="muted">No answer</i>}</p>
                    {!r.correct && q && <p><small>Correct</small> {q.correctAnswers.join("; ")}</p>}
                    {q?.answerExplanation && <p className="muted small">{q.answerExplanation}</p>}
                  </li>
                );
              })}
            </ol>
          </details>
        );
      })}
    </>
  );
}

/** One attempt's results with the decision form: the prototype's `evalDetail`. */
export function EvaluationPage() {
  const { attemptId = "" } = useParams();
  const qc = useQueryClient();
  const key = ["evaluation", attemptId];
  const evaluation = useQuery({ queryKey: key, queryFn: () => getEvaluation(attemptId) });
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const me = useMe().data;
  const workspace = me?.workspaces.find((w) => w.id === me.currentWorkspaceId);

  const retake = useMutation({
    mutationFn: (e: EvaluationDetail) => allowRetake(e.invitationId),
    onSuccess: (_, e) => {
      setMessage(`${e.candidate.name} can take ${e.project.name} again.`);
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["evaluations", e.project.id] });
      void qc.invalidateQueries({ queryKey: ["usage"] });
    },
  });

  const e = evaluation.data;
  if (!e) {
    return evaluation.isError ? (
      <>
        <Link className="back" to="/app/projects"><Icon name="arrow_back" />Projects</Link>
        <p className="alert" role="alert">{evaluation.error.message}</p>
      </>
    ) : (
      <p>Loading…</p>
    );
  }

  const decided = (review: ReviewView | null, text: string) => {
    qc.setQueryData<EvaluationDetail>(key, (old) => old && { ...old, review });
    void qc.invalidateQueries({ queryKey: ["evaluations", e.project.id] });
    setMessage(text);
  };
  const g = e.grade;
  // Only an active project takes retakes; the API refuses the others.
  const canRetake = e.canRetake && e.project.status === "active";
  const c = e.clock;
  const factor = c.timeFactor || 1;
  const pct = g ? percent(g.total, g.max) : 0;

  const downloadPdf = async () => {
    setPreparing(true);
    setPdfError("");
    try {
      // The PDF code and jsPDF load on first use, apart from the app bundle. Their file names change with every
      // release, so a page opened before one asks for files that are gone: only a reload gets the new ones.
      let pdf: typeof import("./pdf");
      let jspdf: typeof import("jspdf");
      try {
        pdf = await import("./pdf");
        jspdf = await pdf.loadJsPdf();
      } catch {
        setPdfError("Vettora was updated since you opened this page. Reload the page, then download the PDF again.");
        return;
      }
      const logo = workspace?.logoUrl ? await pdf.loadLogo(workspace.logoUrl) : null;
      await pdf.downloadEvaluationPdf(jspdf, e, { name: workspace?.name ?? "", color: workspace?.brandColor ?? "", logo });
    } catch {
      setPdfError("The PDF couldn't be created. Check your connection and try again.");
    } finally {
      setPreparing(false);
    }
  };

  return (
    <>
      <Link className="back" to={`/app/projects/${encodeURIComponent(e.project.id)}?tab=evaluations`}>
        <Icon name="arrow_back" />{e.project.name}
      </Link>
      <div className="ph">
        <div className="who big">
          <span className="av" aria-hidden="true">{initials(e.candidate.name)}</span>
          <div>
            <h1>{e.candidate.name}</h1>
            <p className="muted">{e.drawn.title}</p>
          </div>
        </div>
        {(g || canRetake) && (
          <div className="row">
            {g && (
              <button type="button" className="btn filled" disabled={preparing} onClick={() => void downloadPdf()}>
                <Icon name={preparing ? "hourglass_top" : "picture_as_pdf"} />{preparing ? "Preparing…" : "Download PDF"}
              </button>
            )}
            {canRetake && (
              <button type="button" className="btn outlined danger" disabled={retake.isPending} onClick={() => setAsking(true)}>
                <Icon name="restart_alt" />Allow retake
              </button>
            )}
          </div>
        )}
      </div>
      <p role="status" className="notice">{message}</p>
      {pdfError && <p className="alert" role="alert">{pdfError}</p>}
      {retake.isError && <p className="alert" role="alert">{retake.error.message}</p>}

      {!g ? (
        <p className="muted">This attempt is still in progress.</p>
      ) : (
        <>
          <div className="stats">
            <div className="stat hero-s">
              <small>Score</small>
              <b>{g.total}<span>/ {g.max}</span></b>
              <div className="meter"><i style={{ width: `${pct}%` }} /></div>
              <span className="muted">{pct}%</span>
            </div>
            <div className="stat">
              <small>Time spent</small>
              <b>{c.submittedAt === null ? "—" : dur(c.submittedAt - c.startedAt)}</b>
              <span className="muted">
                limit {dur(e.drawn.totalTimeMinutes * MINUTE * factor)}
                {factor > 1 && ` (${extraTime(factor)} extra time)`}
                {c.autoSubmitted && " · submitted when time ran out"}
              </span>
            </div>
            <div className="stat">
              <small>Result</small>
              <div className="rb">{g.result ? <ResultChip result={g.result} /> : <b className="sm">—</b>}</div>
              <span className="muted">Provisional. Review the answers before deciding.</span>
            </div>
            <div className="stat">
              <small>Submitted</small>
              <b className="sm">{dt(c.submittedAt)}</b>
              <span className="muted">started {dt(c.startedAt)}</span>
            </div>
          </div>
          <ResultCharts e={{ ...e, grade: g }} />
          <DecisionForm key={e.attemptId} attemptId={e.attemptId} review={e.review} onSaved={decided} />
          {e.fields.length > 0 && (
            <div className="kv card">
              {e.fields.map((f, i) => (
                <div key={i}><small>{f.title}</small><b>{f.value || "—"}</b></div>
              ))}
            </div>
          )}
          <Results e={{ ...e, grade: g }} />
        </>
      )}

      {e.previous.length > 0 && (
        <>
          <div className="tbar"><h2>Previous attempts</h2></div>
          <ul className="card">
            {e.previous.map((p) => (
              <li key={p.attemptId}>
                {p.submittedAt !== null ? (
                  <Link to={`/app/evaluations/${encodeURIComponent(p.attemptId)}`}>
                    {dt(p.submittedAt)}
                    {p.score && ` · ${p.score.total} / ${p.score.max} (${percent(p.score.total, p.score.max)}%)`}
                  </Link>
                ) : (
                  <span>Started {dt(p.startedAt)} · in progress</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {asking && (
        <ConfirmDialog
          title="Allow retake"
          text={`Allow ${e.candidate.name} to take ${e.project.name} again? The earlier attempt is kept and the new one counts as a candidate this month.`}
          confirmLabel="Allow retake"
          onConfirm={() => retake.mutate(e)}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
