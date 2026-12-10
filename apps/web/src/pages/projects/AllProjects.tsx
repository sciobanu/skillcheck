import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { changeProjectStatus, type ProjectAction, type ProjectStatus, type ProjectSummary } from "../../api";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Icon } from "../../ui/Icon";
import { MenuButton } from "../../ui/MenuButton";
import { Toast, type ToastMessage } from "../../ui/Toast";
import { dmy } from "../members/dates";
import { ACTIONS, MENU_ACTIONS, STATES, STATE_CHIP, STATE_LABEL, erasedAt, mainAction } from "./states";

const PAGE_SIZES = [10, 25, 50];

/** The page numbers the pager shows: all up to 7 pages, else the first, the last and the current ±1, gaps as null. */
function pageWindow(pages: number, current: number): Array<number | null> {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const keep = [...new Set([1, current - 1, current, current + 1, pages])].filter((n) => n >= 1 && n <= pages);
  return keep.flatMap((n, i) => (i > 0 && n - keep[i - 1]! > 1 ? [null, n] : [n]));
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const day = (t: number) => dmy(new Date(t));

type Asking = { project: ProjectSummary; action: ProjectAction };

/** Every project in any state, with search, a state filter, pages and (for Owner and Admin) the state actions. */
export function AllProjects({ projects, canAct }: { projects: ProjectSummary[]; canAct: boolean }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ProjectStatus | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [message, setMessage] = useState<ToastMessage | null>(null);

  const change = useMutation({
    mutationFn: ({ project, action }: Asking) => changeProjectStatus(project.id, action),
    onSuccess: (_, { action }) => {
      setMessage({ text: ACTIONS[action].toast, at: Date.now(), tone: "success" });
      return queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e) => setMessage({ text: e.message, at: Date.now() }),
  });

  const run = (project: ProjectSummary, action: ProjectAction) =>
    ACTIONS[action].confirm ? setAsking({ project, action }) : change.mutate({ project, action });

  const needle = search.trim().toLowerCase();
  const shown = projects.filter(
    (p) =>
      (!filter || p.status === filter) &&
      (!needle || p.name.toLowerCase().includes(needle) || p.description.toLowerCase().includes(needle)),
  );
  const pages = Math.max(1, Math.ceil(shown.length / size));
  const current = Math.min(page, pages);
  const from = (current - 1) * size;
  const rows = shown.slice(from, from + size);

  const chip = (state: ProjectStatus | null, label: string, count: number) => (
    <button
      key={label}
      type="button"
      className="fc"
      aria-pressed={filter === state}
      onClick={() => {
        setFilter(state);
        setPage(1);
      }}
    >
      {label} {count}
    </button>
  );

  return (
    <>
      <details className="card allp">
        <summary>
          <span className="allp-ic"><Icon name="folder" /></span>
          <span className="allp-t">
            <span className="allp-h">All projects <span className="muted">· {projects.length}</span></span>
            <span className="muted">Every project in any state: drafts, ready, paused, archived and recently deleted.</span>
          </span>
          <Icon name="chevron_down" className="chev" />
        </summary>
        <div className="allp-body">
          <div className="filters allp-f">
            <label className="search">
              <Icon name="search" />
              <input
                type="search"
                placeholder="Search projects"
                aria-label="Search projects"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </label>
            <span className="allp-sp" />
            {chip(null, "All", projects.length)}
            {STATES.map((s) => chip(s, STATE_LABEL[s], projects.filter((p) => p.status === s).length))}
          </div>
          <div className="allp-tw">
            <table className="ctable allp-table">
              <thead>
                <tr>
                  <th scope="col">Project</th>
                  <th scope="col">State</th>
                  <th scope="col">Assessment</th>
                  <th scope="col">Candidates</th>
                  <th scope="col">Last change</th>
                  <th scope="col" className="act">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <Row key={p.id} project={p} canAct={canAct} onAction={(a) => run(p, a)} busy={change.isPending} />
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">No projects match.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <nav aria-label="Pages of projects" className="pager">
            <label>
              Rows per page
              <select
                value={size}
                onChange={(e) => {
                  setSize(Number(e.target.value));
                  setPage(1);
                }}
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <span>{shown.length === 0 ? "0 of 0" : `${from + 1}–${from + rows.length} of ${shown.length}`}</span>
            <span className="pager-b">
              <button type="button" className="icon-btn" aria-label="Previous page" disabled={current === 1} onClick={() => setPage(current - 1)}>
                <Icon name="arrow_back" />
              </button>
              {pageWindow(pages, current).map((n, i) =>
                n === null ? (
                  <span key={`gap${i}`} className="pg pg-gap" aria-hidden="true">…</span>
                ) : (
                  <button
                    key={n}
                    type="button"
                    className="pg"
                    aria-label={`Page ${n}`}
                    aria-current={n === current ? "page" : undefined}
                    onClick={() => setPage(n)}
                  >
                    {n}
                  </button>
                ),
              )}
              <button type="button" className="icon-btn" aria-label="Next page" disabled={current === pages} onClick={() => setPage(current + 1)}>
                <Icon name="arrow_forward" />
              </button>
            </span>
          </nav>
        </div>
      </details>
      {asking && (
        <ConfirmDialog
          title={ACTIONS[asking.action].confirm!.title}
          text={ACTIONS[asking.action].confirm!.text(asking.project.name)}
          confirmLabel={ACTIONS[asking.action].label}
          danger={ACTIONS[asking.action].danger}
          onConfirm={() => change.mutate(asking)}
          onClose={() => setAsking(null)}
        />
      )}
      <Toast message={message} />
    </>
  );
}

function Row({
  project: p,
  canAct,
  busy,
  onAction,
}: {
  project: ProjectSummary;
  canAct: boolean;
  busy: boolean;
  onAction: (a: ProjectAction) => void;
}) {
  const deleted = p.status === "deleted";
  const main = mainAction(p);
  const menu = MENU_ACTIONS[p.status];
  const a = p.assessment;
  return (
    <tr>
      <th scope="row" className="allp-name">
        {deleted ? <span className="allp-gone">{p.name}</span> : <Link to={`/app/projects/${p.id}`}>{p.name}</Link>}
        {deleted && p.deletedAt !== null ? (
          <span className="muted">Erased for good on {day(erasedAt(p.deletedAt))}</span>
        ) : (
          p.description && <span className="muted">{p.description}</span>
        )}
      </th>
      <td><span className={STATE_CHIP[p.status]}>{STATE_LABEL[p.status]}</span></td>
      <td className="muted">{a ? `${plural(a.questionCount, "question")} · ${a.totalTimeMinutes} min` : "Not uploaded yet"}</td>
      <td>{p.candidateCount}</td>
      <td className="muted">{day(p.lastChangeAt)}</td>
      <td className="act">
        {canAct && (
          <span className="ab">
            {main && (
              <button
                type="button"
                className="tb pri"
                aria-label={`${ACTIONS[main].label} ${p.name}`}
                data-tip={ACTIONS[main].label}
                disabled={busy}
                onClick={() => onAction(main)}
              >
                <Icon name={ACTIONS[main].icon} />
              </button>
            )}
            {menu.length > 0 && (
              <MenuButton
                variant="icon"
                icon="more_vert"
                align="end"
                label={`More actions for ${p.name}`}
                items={menu.map((action) => ({
                  label: ACTIONS[action].label,
                  icon: ACTIONS[action].icon,
                  danger: ACTIONS[action].danger,
                  disabled: busy,
                  onSelect: () => onAction(action),
                }))}
              />
            )}
          </span>
        )}
      </td>
    </tr>
  );
}
