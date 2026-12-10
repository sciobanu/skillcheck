import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getProjects, type ProjectSummary } from "../../api";
import { useMe } from "../../shell/useMe";
import { ProjectDialog } from "./ProjectDialog";
import { Icon } from "../../ui/Icon";
import { AllProjects } from "./AllProjects";
import { canChangeState } from "./states";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function ProjectCard({ project, onOpen }: { project: ProjectSummary; onOpen: () => void }) {
  const a = project.assessment;
  return (
    <button type="button" className="card pcard" onClick={onOpen}>
      <span className="pc-ic"><Icon name="assignment" /></span>
      <span className="pc-t">{project.name}</span>
      {project.description && <span className="muted pc-d">{project.description}</span>}
      <span className="pc-a">
        <Icon name={a ? "quiz" : "upload_file"} />
        {a ? a.title : "No assessment uploaded yet"}
      </span>
      <span className="pc-s">
        {a && <span><b>{plural(a.questionCount, "question")}</b></span>}
        {a && <span><b>{a.totalTimeMinutes}</b> min</span>}
        <span><b>{project.candidateCount}</b> {project.candidateCount === 1 ? "candidate" : "candidates"}</span>
      </span>
    </button>
  );
}

export function ProjectsPage() {
  const navigate = useNavigate();
  // notice: a toast from the page that sent us here; create: open New project (the dashboard's button).
  const state = useLocation().state as { notice?: string; create?: boolean } | null;
  // Read the notice once, then drop it from the history entry so back/reload don't replay it.
  const [notice] = useState(state?.notice);
  useEffect(() => {
    if (state?.notice || state?.create) navigate(".", { replace: true, state: null });
  }, [state?.notice, state?.create, navigate]);
  const me = useMe().data;
  const workspaceId = me?.currentWorkspaceId;
  const role = me?.workspaces.find((w) => w.id === workspaceId)?.role;
  const [creating, setCreating] = useState(state?.create === true);

  const projects = useQuery({ queryKey: ["projects", workspaceId], queryFn: getProjects });

  const all = projects.data ?? [];
  const active = all.filter((p) => p.status === "active");
  const open = (id: string) => navigate(`/app/projects/${id}`);

  return (
    <>
      <div className="ph">
        <div>
          <h1>Projects</h1>
          <p className="muted">Each project holds one assessment, its candidates and their evaluations.</p>
        </div>
        <button className="fab" type="button" onClick={() => setCreating(true)}>
          <Icon name="add" />New project
        </button>
      </div>
      <p role="status" className="notice">{notice}</p>
      {projects.isError && <p className="alert" role="alert">{projects.error.message}</p>}
      {projects.isPending ? (
        <p role="status">Loading…</p>
      ) : all.length > 0 ? (
        <>
          <h2 className="act-h">Active <span className="muted">· {active.length}</span></h2>
          <p className="muted act-d">Open to candidates: you can invite people and they can take the test.</p>
          {active.length > 0 ? (
            <div className="grid act-g">
              {active.map((p) => (
                <ProjectCard key={p.id} project={p} onOpen={() => open(p.id)} />
              ))}
            </div>
          ) : (
            <p className="muted act-g">No active projects. Activate a ready project from the list below.</p>
          )}
          <AllProjects projects={all} canAct={canChangeState(role)} />
        </>
      ) : (
        !projects.isError && (
          <div className="empty">
            <Icon name="folder_open" />
            <h2>No projects yet</h2>
            <p className="muted">Choose New project to start from a template or upload your own assessment JSON, then assign candidates.</p>
          </div>
        )
      )}

      {creating && <ProjectDialog onClose={() => setCreating(false)} onSaved={(p) => open(p.id)} />}
    </>
  );
}
