import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { createFromTemplate, getProjects, getTemplates, type ProjectSummary } from "../../api";
import { useMe } from "../../shell/useMe";
import { ProjectDialog } from "./ProjectDialog";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function ProjectCard({ project, onOpen }: { project: ProjectSummary; onOpen: () => void }) {
  const a = project.assessment;
  return (
    <button type="button" className={`card pcard${project.archived ? " arch" : ""}`} onClick={onOpen}>
      <span className="row pc-top">
        <span className="pc-ic"><span className="ms" aria-hidden="true">{project.archived ? "inventory_2" : "assignment"}</span></span>
        {project.archived && <span className="chip">Archived</span>}
      </span>
      <span className="pc-t">{project.name}</span>
      {project.description && <span className="muted pc-d">{project.description}</span>}
      <span className="pc-a">
        <span className="ms" aria-hidden="true">{a ? "quiz" : "upload_file"}</span>
        {a ? a.title : "No assessment uploaded yet"}
      </span>
      {a && (
        <span className="pc-s">
          <span><b>{plural(a.questionCount, "question")}</b></span>
          <span><b>{a.totalTimeMinutes}</b> min</span>
        </span>
      )}
    </button>
  );
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const state = useLocation().state as { notice?: string } | null;
  // Read the notice once, then drop it from the history entry so back/reload don't replay it.
  const [notice] = useState(state?.notice);
  useEffect(() => {
    if (state?.notice) navigate(".", { replace: true, state: null });
  }, [state?.notice, navigate]);
  const workspaceId = useMe().data?.currentWorkspaceId;
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);

  const projects = useQuery({ queryKey: ["projects", workspaceId], queryFn: getProjects });
  const templates = useQuery({ queryKey: ["templates"], queryFn: getTemplates });
  const fromTemplate = useMutation({
    mutationFn: createFromTemplate,
    onSuccess: (p) => navigate(`/app/projects/${p.id}`),
  });

  const all = projects.data ?? [];
  const archivedCount = all.filter((p) => p.archived).length;
  const shown = all.filter((p) => showArchived || !p.archived);
  const open = (id: string) => navigate(`/app/projects/${id}`);

  return (
    <>
      <div className="ph">
        <div>
          <h1>Projects</h1>
          <p className="muted">Each project holds one assessment, its candidates and their evaluations.</p>
        </div>
        <button className="fab" type="button" onClick={() => setCreating(true)}>
          <span className="ms" aria-hidden="true">add</span>New project
        </button>
      </div>
      <p role="status" className="notice">{notice}</p>
      {projects.isError && <p className="alert" role="alert">{projects.error.message}</p>}
      {archivedCount > 0 && (
        <label className="sw">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived ({archivedCount})
        </label>
      )}
      {projects.isPending ? (
        <p role="status">Loading…</p>
      ) : shown.length > 0 ? (
        <div className="grid">
          {shown.map((p) => (
            <ProjectCard key={p.id} project={p} onOpen={() => open(p.id)} />
          ))}
        </div>
      ) : (
        !projects.isError && (
          <div className="empty">
            <span className="ms" aria-hidden="true">folder_open</span>
            <h2>No projects yet</h2>
            <p className="muted">Create a project, upload its assessment JSON, then assign candidates.</p>
          </div>
        )
      )}

      {templates.data && templates.data.length > 0 && (
        <section aria-labelledby="tpl-h">
          <h2 id="tpl-h" className="sec-h">Start from a template</h2>
          {fromTemplate.error && <p className="alert" role="alert">{fromTemplate.error.message}</p>}
          <div className="grid">
            {templates.data.map((t) => (
              <div key={t.id} className="card tcard">
                <h3>{t.title}</h3>
                <p className="muted pc-d">{t.description}</p>
                <p className="small muted">{plural(t.questionCount, "question")} · {t.totalTimeMinutes} min</p>
                <div className="row">
                  <button
                    className="btn tonal"
                    type="button"
                    disabled={fromTemplate.isPending}
                    onClick={() => fromTemplate.mutate(t.id)}
                  >
                    Use template
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {creating && <ProjectDialog onClose={() => setCreating(false)} onSaved={(p) => open(p.id)} />}
    </>
  );
}
