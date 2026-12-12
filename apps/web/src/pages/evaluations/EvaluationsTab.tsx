import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { getEvaluations, type Decision, type EvaluationRow } from "../../api";
import { dur } from "../take/format";
import { downloadEvaluationsCsv } from "./csv";
import {
  DECISION_CHIP,
  DECISION_LABEL,
  RESULT_CHIP,
  RESULT_LABEL,
  activityText,
  dt,
  extraTime,
  percent,
  type Result,
} from "./labels";
import { Icon, type IconName } from "../../ui/Icon";

type SortKey = "name" | "score" | "time" | "submitted";
type Filters = {
  q: string;
  status: "all" | EvaluationRow["status"];
  result: "all" | Result;
  decision: "all" | "none" | Decision;
};

const sortValue: Record<SortKey, (r: EvaluationRow) => string | number> = {
  name: (r) => r.candidate.name.toLowerCase(),
  score: (r) => (r.score ? (r.score.max ? r.score.total / r.score.max : 0) : -1),
  time: (r) => r.timeSpentMs ?? -1,
  submitted: (r) => r.submittedAt ?? 0,
};

function narrow(rows: EvaluationRow[], f: Filters, sort: SortKey, dir: 1 | -1): EvaluationRow[] {
  const q = f.q.trim().toLowerCase();
  return rows
    .filter((r) => !q || `${r.candidate.name} ${r.candidate.email}`.toLowerCase().includes(q))
    .filter((r) => f.status === "all" || r.status === f.status)
    .filter((r) => f.result === "all" || (r.score !== null && r.score.result === f.result))
    .filter(
      (r) =>
        f.decision === "all" ||
        (r.score !== null && (f.decision === "none" ? !r.review : r.review?.decision === f.decision)),
    )
    .sort((x, y) => {
      const a = sortValue[sort](x);
      const b = sortValue[sort](y);
      return (a < b ? -1 : a > b ? 1 : 0) * dir;
    });
}

function Empty({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <b>{title}</b>
      <p className="muted">{text}</p>
    </div>
  );
}

export function StatusChip({ status }: { status: EvaluationRow["status"] }) {
  if (status === "not_started") return <span className="chip">Not started</span>;
  if (status === "in_progress") return <span className="chip pri"><Icon name="timer" />In progress</span>;
  return <span className="chip ok"><Icon name="check" />Submitted</span>;
}

export function ResultChip({ result }: { result: Result }) {
  const [cls, icon] = RESULT_CHIP[result];
  return <span className={`chip ${cls}`}><Icon name={icon} />{RESULT_LABEL[result]}</span>;
}

export function DecisionChip({ decision }: { decision: Decision }) {
  const [cls, icon] = DECISION_CHIP[decision];
  return <span className={`chip ${cls}`}><Icon name={icon} />{DECISION_LABEL[decision]}</span>;
}

/** The project's evaluations: one row per invitation, the latest submitted attempt's results. */
export function EvaluationsTab({ projectId, hasFile }: { projectId: string; hasFile: boolean }) {
  const navigate = useNavigate();
  const evaluations = useQuery({
    queryKey: ["evaluations", projectId],
    queryFn: () => getEvaluations(projectId),
    enabled: hasFile,
  });
  const [f, setF] = useState<Filters>({ q: "", status: "all", result: "all", decision: "all" });
  const [sort, setSort] = useState<SortKey>("submitted");
  const [dir, setDir] = useState<1 | -1>(-1);

  if (!hasFile)
    return (
      <Empty icon="upload_file" title="Upload the assessment first" text="Open the Assessment tab and upload the JSON file with the questions." />
    );
  if (evaluations.isError) return <p className="alert" role="alert">{evaluations.error.message}</p>;
  const v = evaluations.data;
  if (!v) return <p>Loading…</p>;
  if (v.rows.length === 0)
    return <Empty icon="person_add" title="No candidates invited yet" text="Invite candidates from the Candidates page." />;

  const sub = v.rows.filter((r) => r.score !== null);
  const avg = sub.length ? Math.round((sub.reduce((t, r) => t + (r.score!.max ? r.score!.total / r.score!.max : 0), 0) / sub.length) * 100) : null;
  const avgTime = sub.length ? sub.reduce((t, r) => t + (r.timeSpentMs ?? 0), 0) / sub.length : null;
  const rows = narrow(v.rows, f, sort, dir);
  const set = <K extends keyof Filters>(k: K, value: Filters[K]) => setF((old) => ({ ...old, [k]: value }));
  const sortBy = (k: SortKey) => {
    if (sort === k) setDir((d) => (d === 1 ? -1 : 1));
    else {
      setSort(k);
      setDir(k === "name" ? 1 : -1);
    }
  };
  const open = (r: EvaluationRow) => r.attemptId && navigate(`/app/evaluations/${encodeURIComponent(r.attemptId)}`);
  const sortable = (k: SortKey, label: string, numeric = false) => (
    <th className={numeric ? "n" : undefined} aria-sort={sort === k ? (dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" className="sortb" onClick={() => sortBy(k)}>
        {label}
        {sort === k && <Icon name={dir === 1 ? "arrow_upward" : "arrow_downward"} />}
      </button>
    </th>
  );

  return (
    <>
      <div className="stats">
        <div className="stat"><small>Submitted</small><b>{sub.length}<span>/ {v.rows.length}</span></b></div>
        <div className="stat"><small>Average score</small><b>{avg === null ? "—" : `${avg}%`}</b></div>
        <div className="stat">
          <small>Average time spent</small>
          <b>{avgTime === null ? "—" : dur(avgTime)}</b>
          {v.project.totalTimeMinutes !== null && <span className="muted">limit {v.project.totalTimeMinutes}:00</span>}
        </div>
        <div className="stat"><small>Meet thresholds</small><b>{sub.filter((r) => r.score!.result === "ok").length}<span>/ {sub.length}</span></b></div>
        <div className="stat"><small>Decided</small><b>{sub.filter((r) => r.review).length}<span>/ {sub.length}</span></b></div>
      </div>
      <div className="filters">
        <label className="search">
          <Icon name="search" />
          <input type="search" placeholder="Search candidates" aria-label="Search candidates" value={f.q} onChange={(e) => set("q", e.target.value)} />
        </label>
        <select className="sel" aria-label="Status" value={f.status} onChange={(e) => set("status", e.target.value as Filters["status"])}>
          <option value="all">Any status</option>
          <option value="submitted">Submitted</option>
          <option value="in_progress">In progress</option>
          <option value="not_started">Not started</option>
        </select>
        <select className="sel" aria-label="Result" value={f.result} onChange={(e) => set("result", e.target.value as Filters["result"])}>
          <option value="all">Any result</option>
          {(Object.keys(RESULT_LABEL) as Result[]).map((k) => <option key={k} value={k}>{RESULT_LABEL[k]}</option>)}
        </select>
        <select className="sel" aria-label="Decision" value={f.decision} onChange={(e) => set("decision", e.target.value as Filters["decision"])}>
          <option value="all">Any decision</option>
          <option value="none">Not decided</option>
          {(Object.keys(DECISION_LABEL) as Decision[]).map((k) => <option key={k} value={k}>{DECISION_LABEL[k]}</option>)}
        </select>
      </div>
      <div className="tbar">
        <h2>Evaluations</h2>
        {sub.length > 0 && (
          <button type="button" className="btn text" onClick={() => downloadEvaluationsCsv(v)}>
            <Icon name="download" />Download CSV
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <Empty icon="filter_alt_off" title="No candidates match" text="Change the search or the filters." />
      ) : (
        <div className="tablewrap">
          <table className="dt stack">
            <thead>
              <tr>
                {sortable("name", "Candidate")}
                <th>Status</th>
                {sortable("score", "Score", true)}
                <th>Result</th>
                <th>Decision</th>
                {sortable("time", "Time spent", true)}
                <th>Activity</th>
                {sortable("submitted", "Submitted")}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const g = r.score;
                const act = r.activity;
                return (
                  <tr
                    key={r.invitationId}
                    className={r.attemptId ? "click" : undefined}
                    tabIndex={r.attemptId ? 0 : undefined}
                    onClick={() => open(r)}
                    onKeyDown={(e) => e.key === "Enter" && open(r)}
                  >
                    <td><span className="who"><span><b>{r.candidate.name}</b><small className="muted">{r.candidate.email}</small></span></span></td>
                    <td data-l="Status"><StatusChip status={r.status} /></td>
                    <td data-l="Score" className="n">
                      {g && <><b>{g.total}</b> / {g.max} <small className="muted">{percent(g.total, g.max)}%</small></>}
                    </td>
                    <td data-l="Result">{g?.result && <ResultChip result={g.result} />}</td>
                    <td data-l="Decision">{g && r.review && <DecisionChip decision={r.review.decision} />}</td>
                    <td data-l="Time spent" className="n">
                      {r.timeSpentMs !== null && dur(r.timeSpentMs)}
                      {g && r.autoSubmitted && <> <span className="chip warn s" title="Submitted automatically when the time ran out">time out</span></>}
                      {g && r.timeFactor > 1 && <> <span className="chip ter s">{extraTime(r.timeFactor)} time</span></>}
                    </td>
                    <td data-l="Activity">
                      {act &&
                        (act.leaves || act.closes || act.pastes || act.captures || act.selects ? (
                          <span className="chip warn s" title={activityText(act)}>
                            <Icon name="visibility_off" />
                            {[act.leaves || !(act.closes || act.captures || act.selects) ? `${act.leaves}× left` : "", act.closes ? `${act.closes}× closed` : "", act.captures ? `${act.captures}× capture` : "", act.selects ? `${act.selects}× select` : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        ) : (
                          <span className="muted small">—</span>
                        ))}
                    </td>
                    <td data-l="Submitted">{r.submittedAt !== null && dt(r.submittedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
