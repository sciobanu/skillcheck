import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { createFromTemplate, createProject, getTemplates, updateProject, type ProjectDetail } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Creates a project, blank or from a template, or edits `project` when given. Mounted only while open. */
export function ProjectDialog({
  project,
  onClose,
  onSaved,
  actions,
  error: outerError,
}: {
  project?: ProjectDetail;
  onClose: () => void;
  onSaved: (saved: ProjectDetail) => void;
  /** Extra buttons for edit mode (duplicate, archive, delete). */
  actions?: ReactNode;
  /** An error from one of those actions. */
  error?: string | undefined;
}) {
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [welcome, setWelcome] = useState(project?.welcome ?? "");
  const [linkDays, setLinkDays] = useState(String(project?.linkDays ?? 14));
  const [error, setError] = useState<string>();
  const [tplOpen, setTplOpen] = useState(false);
  const descId = useId();
  const hintId = useId();

  const save = useMutation({
    mutationFn: (b: { name: string; description: string; welcome: string; linkDays?: number }) =>
      project ? updateProject(project.id, b) : createProject(b),
    onSuccess: onSaved,
    onError: (e) => setError(e.message),
  });
  const templates = useQuery({ queryKey: ["templates"], queryFn: getTemplates, enabled: !project });
  const fromTemplate = useMutation({
    mutationFn: createFromTemplate,
    onSuccess: onSaved,
    onError: (e) => setError(e.message),
  });
  const busy = save.isPending || fromTemplate.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Enter a project name.");
    const days = Number(linkDays);
    if (project && !(Number.isInteger(days) && days >= 1 && days <= 90)) return setError("Links expire after 1 to 90 days.");
    setError(undefined);
    save.mutate({ name: trimmed, description: description.trim(), welcome: welcome.trim(), ...(project && { linkDays: days }) });
  };

  return (
    <Dialog open title={project ? "Edit project" : "New project"} onClose={onClose}>
      {!project && templates.data && templates.data.length > 0 && (
        <section aria-labelledby="tpl-h" className="tpl">
          <h3 id="tpl-h">
            <button type="button" className="tpl-toggle" aria-expanded={tplOpen} aria-controls="tpl-list" onClick={() => setTplOpen((o) => !o)}>
              <span>Start from a template</span>
              <small>{plural(templates.data.length, "template")}</small>
              <Icon name="chevron_down" size={20} className={tplOpen ? "open" : ""} />
            </button>
          </h3>
          {tplOpen && (
            <ul id="tpl-list" className="tpl-list">
              {templates.data.map((t) => (
                <li key={t.id} className="tpl-row">
                  <span className="tpl-t">
                    <b>{t.title}</b>
                    <small className="muted">{plural(t.questionCount, "question")} · {t.totalTimeMinutes} min</small>
                    <small className="muted tpl-d">{t.description}</small>
                  </span>
                  <button className="btn tonal" type="button" disabled={busy} aria-label={`Use template ${t.title}`} onClick={() => fromTemplate.mutate(t.id)}>
                    Use
                  </button>
                </li>
              ))}
            </ul>
          )}
          <h3 className="tpl-or">Or start with a blank project</h3>
        </section>
      )}
      <form onSubmit={submit} noValidate>
        <label className="tf">
          <span>Name</span>
          <input value={name} maxLength={80} placeholder="e.g. Backend developer, spring round" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="tf">
          <label htmlFor={descId}>Description (internal)</label>
          <input id={descId} aria-describedby={hintId} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          <small id={hintId} className="tf-hint">Only members of your organization see this, never candidates.</small>
        </div>
        <label className="tf">
          <span>Welcome message for candidates</span>
          <textarea
            rows={3}
            value={welcome}
            maxLength={600}
            placeholder="Shown on the candidate's assessment card and before they start"
            onChange={(e) => setWelcome(e.target.value)}
          />
        </label>
        {project && (
          <label className="tf">
            <span>Links expire after (days)</span>
            <input type="number" min={1} max={90} value={linkDays} onChange={(e) => setLinkDays(e.target.value)} />
          </label>
        )}
        <FormError message={error ?? outerError} />
        <div className="dlg-act">
          {actions}
          <button className="btn text" type="button" onClick={onClose}>Cancel</button>
          <button className="btn filled" type="submit" disabled={busy}>{project ? "Save" : "Create"}</button>
        </div>
      </form>
    </Dialog>
  );
}
