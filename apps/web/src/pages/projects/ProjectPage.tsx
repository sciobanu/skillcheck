import type { Question } from "@skillcheck/engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { changeProjectStatus, duplicateProject, getProject, type ProjectAction, type ProjectDetail } from "../../api";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { MenuButton, type MenuItem } from "../../ui/MenuButton";
import { Toast, type ToastMessage } from "../../ui/Toast";
import { useMe } from "../../shell/useMe";
import { dmy } from "../members/dates";
import { EvaluationsTab } from "../evaluations/EvaluationsTab";
import { AssessmentGuide } from "./AssessmentGuide";
import { AssessmentView } from "./AssessmentView";
import { ProjectCandidates } from "./ProjectCandidates";
import { ProjectDialog } from "./ProjectDialog";
import { QuestionDialog } from "./QuestionDialog";
import { UploadZone } from "./UploadZone";
import { Icon } from "../../ui/Icon";
import { ACTIONS, DELETE_ACTIVE_HINT, MENU_ACTIONS, STATE_CHIP, STATE_LABEL, canChangeState, mainAction, stateBanner } from "./states";

export function ProjectPage() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const project = useQuery({ queryKey: ["project", projectId], queryFn: () => getProject(projectId) });
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState(false);
  const [question, setQuestion] = useState<Question>();
  const [params, setParams] = useSearchParams();
  const firstTab = useRef<"evaluations" | "assessment">(undefined);

  const saved = (p: ProjectDetail, text: string) => {
    qc.setQueryData(["project", p.id], p);
    void qc.invalidateQueries({ queryKey: ["projects"] });
    setMessage(text);
  };

  const me = useMe().data;
  const role = me?.workspaces.find((w) => w.id === me.currentWorkspaceId)?.role;
  const canAct = canChangeState(role);
  const [asking, setAsking] = useState<ProjectAction | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const change = useMutation({
    mutationFn: ({ id, action }: { id: string; action: ProjectAction }) => changeProjectStatus(id, action),
    onSuccess: (updated, { action }) => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      if (action === "delete") {
        navigate("/app/projects", { state: { notice: ACTIONS.delete.toast } });
        return;
      }
      qc.setQueryData(["project", updated.id], updated);
      setToast({ text: ACTIONS[action].toast, at: Date.now(), tone: "success" });
    },
    onError: (e) => setToast({ text: e.message, at: Date.now() }),
  });
  const duplicate = useMutation({
    mutationFn: (p: ProjectDetail) => duplicateProject(p.id),
    onSuccess: (copy) => {
      saved(copy, "Project duplicated");
      navigate(`/app/projects/${copy.id}`);
    },
    onError: (e) => setToast({ text: e.message, at: Date.now() }),
  });

  const p = project.data;
  if (!p) {
    return project.isError ? (
      <>
        <Link className="back" to="/app/projects"><Icon name="arrow_back" />Projects</Link>
        <p className="alert" role="alert">{project.error.message}</p>
      </>
    ) : (
      <p>Loading…</p>
    );
  }
  const archived = p.status === "archived";
  const busy = change.isPending || duplicate.isPending;
  const run = (action: ProjectAction) => (ACTIONS[action].confirm ? setAsking(action) : change.mutate({ id: p.id, action }));
  const main = canAct ? mainAction(p) : null;
  const banner = stateBanner(p.status, dmy(new Date(p.status === "suspended" ? (p.suspendedAt ?? p.statusChangedAt) : p.statusChangedAt)));
  const menuActions = canAct ? MENU_ACTIONS[p.status].filter((a) => a !== "delete") : [];
  const menu: MenuItem[] = [
    ...menuActions.map((a) => ({ label: ACTIONS[a].label, icon: ACTIONS[a].icon, disabled: busy, onSelect: () => run(a) })),
    { label: "Duplicate", icon: "content_copy" as const, disabled: busy, onSelect: () => duplicate.mutate(p) },
    ...(canAct && p.status !== "deleted"
      ? [
          { separator: true as const },
          MENU_ACTIONS[p.status].includes("delete")
            ? { label: ACTIONS.delete.label, icon: ACTIONS.delete.icon, danger: true, disabled: busy, onSelect: () => run("delete") }
            : { label: ACTIONS.delete.label, icon: ACTIONS.delete.icon, disabled: true, hint: DELETE_ACTIVE_HINT, onSelect: () => undefined },
        ]
      : []),
  ];
  const file = p.assessment ? { ...p, assessment: p.assessment } : undefined;
  const editQuestion = question && file && file.assessment.sections.some((s) => s.questions.some((q) => q.id === question.id)) ? question : undefined;
  const section = editQuestion && file?.assessment.sections.find((s) => s.questions.some((q) => q.id === editQuestion.id));
  const asked = params.get("tab");
  // The default tab is set when the page opens, so a file uploaded here doesn't switch it (and close the upload dialog).
  firstTab.current ??= file ? "evaluations" : "assessment";
  const tab = asked === "evaluations" || asked === "candidates" || asked === "assessment" ? asked : firstTab.current;
  const tabs = [
    ["evaluations", "Evaluations"],
    ["candidates", "Candidates"],
    ["assessment", "Assessment"],
  ] as const;

  return (
    <>
      <Link className="back" to="/app/projects"><Icon name="arrow_back" />Projects</Link>
      <div className="ph">
        <div>
          <div className="ph-t">
            <h1>{p.name}</h1>
            <span className={STATE_CHIP[p.status]}>{STATE_LABEL[p.status]}</span>
          </div>
          {p.description && <p className="muted pre">{p.description}</p>}
        </div>
        <div className="row">
          {file && (
            <Link className="btn outlined" to={`/app/projects/${encodeURIComponent(p.id)}/preview`}>
              <Icon name="visibility" />Preview test
            </Link>
          )}
          {!archived && (
            <button className="btn tonal" type="button" onClick={() => setEditing(true)}>
              <Icon name="edit" />Edit project
            </button>
          )}
          {main && (
            <button className="btn filled" type="button" disabled={busy} onClick={() => run(main)}>
              <Icon name={ACTIONS[main].icon} />{ACTIONS[main].label}
            </button>
          )}
          <MenuButton variant="icon" icon="more_vert" align="end" label="More project actions" items={menu} />
        </div>
      </div>
      {banner && (
        <p className={`pbanner ps-${p.status}`}>
          <Icon name={p.status === "suspended" ? "pause_circle" : p.status === "archived" ? "inventory_2" : "info"} />
          <span>{banner}</span>
        </p>
      )}
      <p role="status" className="notice">{message}</p>

      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`tab-${k}`}
            aria-selected={tab === k}
            aria-controls="tabpanel"
            className={`tab${tab === k ? " on" : ""}`}
            onClick={() => setParams({ tab: k }, { replace: true })}
          >
            {label}
          </button>
        ))}
      </div>
      <section role="tabpanel" id="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === "evaluations" ? (
          <EvaluationsTab projectId={p.id} hasFile={!!file} />
        ) : tab === "candidates" ? (
          <ProjectCandidates projectId={p.id} projectName={p.name} canInvite={p.status === "active" && !!file} />
        ) : (
          <>
            {!archived && <AssessmentGuide project={p} />}
            {file && <AssessmentView project={file} onEdit={archived ? undefined : setQuestion} />}
            {!archived && (
              <UploadZone
                key={p.id}
                projectId={p.id}
                replacing={!!file}
                onUploaded={(saved_, text) => saved(saved_, text)}
              />
            )}
          </>
        )}
      </section>

      {editing && (
        <ProjectDialog
          project={p}
          onClose={() => setEditing(false)}
          onSaved={(updated) => {
            setEditing(false);
            saved(updated, "Project saved");
          }}
        />
      )}
      {asking && (
        <ConfirmDialog
          title={ACTIONS[asking].confirm!.title}
          text={ACTIONS[asking].confirm!.text(p.name)}
          confirmLabel={ACTIONS[asking].label}
          danger={ACTIONS[asking].danger}
          onConfirm={() => change.mutate({ id: p.id, action: asking })}
          onClose={() => setAsking(null)}
        />
      )}
      <Toast message={toast} />
      {editQuestion && file && !archived && (
        <QuestionDialog
          project={file}
          question={editQuestion}
          sectionLabel={`Section ${section?.id} · ${section?.title}`}
          onClose={() => setQuestion(undefined)}
          onSaved={(updated) => {
            setQuestion(undefined);
            saved(updated, `Question ${editQuestion.id} saved`);
          }}
        />
      )}
    </>
  );
}
