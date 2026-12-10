import type { Question } from "@skillcheck/engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { changeProjectStatus, deleteProject, duplicateProject, getProject, type ProjectDetail } from "../../api";
import { EvaluationsTab } from "../evaluations/EvaluationsTab";
import { AssessmentGuide } from "./AssessmentGuide";
import { AssessmentView } from "./AssessmentView";
import { ProjectDialog } from "./ProjectDialog";
import { QuestionDialog } from "./QuestionDialog";
import { UploadZone } from "./UploadZone";
import { Icon } from "../../ui/Icon";

export function ProjectPage() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const project = useQuery({ queryKey: ["project", projectId], queryFn: () => getProject(projectId) });
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState(false);
  const [question, setQuestion] = useState<Question>();
  const [params, setParams] = useSearchParams();

  const saved = (p: ProjectDetail, text: string) => {
    qc.setQueryData(["project", p.id], p);
    void qc.invalidateQueries({ queryKey: ["projects"] });
    setMessage(text);
  };

  const archive = useMutation({
    mutationFn: (p: ProjectDetail) => changeProjectStatus(p.id, p.status === "archived" ? "reactivate" : "archive"),
    onSuccess: (p) => {
      setEditing(false);
      saved(p, p.status === "archived" ? "Project archived" : "Project reactivated");
    },
  });
  const duplicate = useMutation({
    mutationFn: (p: ProjectDetail) => duplicateProject(p.id),
    onSuccess: (copy) => {
      setEditing(false);
      saved(copy, "Project duplicated");
      navigate(`/app/projects/${copy.id}`);
    },
  });
  const remove = useMutation({
    mutationFn: (p: ProjectDetail) => deleteProject(p.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      navigate("/app", { state: { notice: "Project deleted" } });
    },
  });

  const p = project.data;
  if (!p) {
    return project.isError ? (
      <>
        <Link className="back" to="/app"><Icon name="arrow_back" />Projects</Link>
        <p className="alert" role="alert">{project.error.message}</p>
      </>
    ) : (
      <p>Loading…</p>
    );
  }
  const busy = archive.isPending || duplicate.isPending || remove.isPending;
  const file = p.assessment ? { ...p, assessment: p.assessment } : undefined;
  const editQuestion = question && file && file.assessment.sections.some((s) => s.questions.some((q) => q.id === question.id)) ? question : undefined;
  const section = editQuestion && file?.assessment.sections.find((s) => s.questions.some((q) => q.id === editQuestion.id));
  const asked = params.get("tab");
  const tab = asked === "evaluations" || asked === "assessment" ? asked : file ? "evaluations" : "assessment";
  const tabs = [
    ["evaluations", "Evaluations"],
    ["assessment", "Assessment"],
  ] as const;

  return (
    <>
      <Link className="back" to="/app"><Icon name="arrow_back" />Projects</Link>
      <div className="ph">
        <div>
          <h1>{p.name}</h1>
          {p.status === "archived" && <span className="chip">Archived</span>}
          {p.description && <p className="muted pre">{p.description}</p>}
        </div>
        <div className="row">
          {file && (
            <Link className="btn outlined" to={`/app/projects/${encodeURIComponent(p.id)}/preview`}>
              <Icon name="visibility" />Preview as candidate
            </Link>
          )}
          <button className="btn tonal" type="button" onClick={() => setEditing(true)}>
            <Icon name="edit" />Edit project
          </button>
        </div>
      </div>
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
        ) : (
          <>
            <AssessmentGuide />
            {file && <AssessmentView project={file} onEdit={setQuestion} />}
            <UploadZone
              key={p.id}
              projectId={p.id}
              replacing={!!file}
              onUploaded={(saved_, text) => saved(saved_, text)}
            />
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
          error={(archive.error ?? duplicate.error ?? remove.error)?.message}
          actions={
            <>
              <button className="btn text danger" type="button" disabled={busy} onClick={() => window.confirm(`Delete “${p.name}”? The project and its assessment will be deleted. Its invitations and results are deleted too.`) && remove.mutate(p)}>
                Delete
              </button>
              <button className="btn text" type="button" disabled={busy} onClick={() => archive.mutate(p)}>
                {p.status === "archived" ? "Reactivate" : "Archive"}
              </button>
              <button className="btn text left" type="button" disabled={busy} onClick={() => duplicate.mutate(p)}>
                Duplicate
              </button>
            </>
          }
        />
      )}
      {editQuestion && file && (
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
