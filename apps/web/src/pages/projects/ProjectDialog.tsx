import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { createProject, updateProject, type ProjectDetail } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";

/** Creates a project, or edits `project` when given. Mounted only while open. */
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

  const save = useMutation({
    mutationFn: (b: { name: string; description: string; welcome: string; linkDays?: number }) =>
      project ? updateProject(project.id, b) : createProject(b),
    onSuccess: onSaved,
    onError: (e) => setError(e.message),
  });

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
      <form onSubmit={submit} noValidate>
        <label className="tf">
          <span>Name</span>
          <input value={name} maxLength={80} placeholder="e.g. Backend developer, spring round" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="tf">
          <span>Description (admins only)</span>
          <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
        </label>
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
          <button className="btn filled" type="submit" disabled={save.isPending}>{project ? "Save" : "Create"}</button>
        </div>
      </form>
    </Dialog>
  );
}
