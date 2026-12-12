import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  cancelInvitation,
  createCandidate,
  inviteCandidate,
  type InviteOptions,
  updateCandidate,
  type CandidateView,
  type ExtraTime,
  type ProjectSummary,
} from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";
import { inviteOptionsOf, StartOptions, useStartForm } from "./StartOptions";

const EXTRA_TIME: { value: ExtraTime; label: string }[] = [
  { value: 0, label: "None" },
  { value: 25, label: "+25%" },
  { value: 50, label: "+50%" },
  { value: 100, label: "+100%" },
];

/** Creates a candidate, or edits `candidate` when given, then syncs the ticked projects. Mounted only while open. */
export function CandidateDialog({
  candidate,
  projects,
  onClose,
  onSaved,
}: {
  candidate?: CandidateView | undefined;
  /** Active projects, the only ones that take invitations. */
  projects: ProjectSummary[];
  onClose: () => void;
  /** `notice` is set when the candidate was saved but an invitation step then failed. */
  onSaved: (notice?: string) => void;
}) {
  const [name, setName] = useState(candidate?.name ?? "");
  const [email, setEmail] = useState(candidate?.email ?? "");
  const [extraTime, setExtraTime] = useState<ExtraTime>(candidate?.extraTime ?? 0);
  const [ticked, setTicked] = useState(() => new Set(candidate?.invitations.map((i) => i.projectId)));
  const [error, setError] = useState<string>();
  const [start, setStart] = useStartForm();
  // Projects ticked now that weren't before: each sends an invitation with the start options.
  const inviting = projects.some((p) => ticked.has(p.id) && !candidate?.invitations.some((i) => i.projectId === p.id));

  const save = useMutation({
    mutationFn: async (options: InviteOptions) => {
      const b = { name: name.trim(), email: email.trim(), extraTime };
      const saved = candidate ? await updateCandidate(candidate.id, b) : await createCandidate(b);
      try {
        for (const p of projects) {
          const existing = candidate?.invitations.find((i) => i.projectId === p.id);
          if (ticked.has(p.id) && !existing) await inviteCandidate(saved.id, p.id, options);
          if (!ticked.has(p.id) && existing) await cancelInvitation(existing.id);
        }
      } catch (e) {
        return `${b.name} was saved, but an invitation failed: ${(e as Error).message}`;
      }
      return undefined;
    },
    onSuccess: (notice) => onSaved(notice),
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Enter the candidate's name.");
    if (!email.trim()) return setError("Enter the candidate's email.");
    const options = inviting ? inviteOptionsOf(start) : {};
    if (typeof options === "string") return setError(options);
    setError(undefined);
    save.mutate(options);
  };

  const toggle = (id: string) =>
    setTicked((t) => {
      const next = new Set(t);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Dialog open title={candidate ? "Edit candidate" : "New candidate"} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <label className="tf">
          <span>Full name</span>
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="tf">
          <span>Email</span>
          <input type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="tf">
          <span>Extra time</span>
          <select value={extraTime} onChange={(e) => setExtraTime(Number(e.target.value) as ExtraTime)}>
            {EXTRA_TIME.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
        <p className="hint">An accommodation, for example for dyslexia.</p>
        <fieldset className="tf">
          <legend>Invite to projects</legend>
          {projects.map((p) => (
            <label key={p.id} className="row">
              <input type="checkbox" checked={ticked.has(p.id)} onChange={() => toggle(p.id)} />
              {p.name}
            </label>
          ))}
        </fieldset>
        <p className="hint">Unticking a project cancels that invitation; its link stops working.</p>
        {inviting && <StartOptions form={start} onChange={setStart} withCalendarInvite />}
        <FormError message={error} />
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>Cancel</button>
          <button className="btn filled" type="submit" disabled={save.isPending}>{candidate ? "Save" : "Create"}</button>
        </div>
      </form>
    </Dialog>
  );
}
