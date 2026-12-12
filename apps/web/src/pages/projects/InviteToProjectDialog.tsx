import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { createCandidate, deleteCandidate, inviteCandidate, type CandidateView, type ExtraTime, type InviteOptions } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";
import { inviteOptionsOf, StartOptions, useStartForm } from "../candidates/StartOptions";

const EXTRA_TIME: { value: ExtraTime; label: string }[] = [
  { value: 0, label: "None" },
  { value: 25, label: "+25%" },
  { value: 50, label: "+50%" },
  { value: 100, label: "+100%" },
];

const people = (n: number) => (n === 1 ? "1 candidate" : `${n} candidates`);

/**
 * Invites candidates to one project: ticked existing candidates, and optionally a new one, who is created first.
 * Mounted only while open.
 */
export function InviteToProjectDialog({
  projectId,
  projectName,
  candidates,
  onClose,
  onDone,
}: {
  projectId: string;
  projectName: string;
  /** Candidates not yet invited to this project. */
  candidates: CandidateView[];
  onClose: () => void;
  /** `problem` is set when some invitations went out but a later one failed. */
  onDone: (text: string, problem?: string) => void;
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [extraTime, setExtraTime] = useState<ExtraTime>(0);
  const [error, setError] = useState<string>();
  const [start, setStart] = useStartForm();

  const adding = name.trim() !== "" || email.trim() !== "";

  const send = useMutation({
    mutationFn: async (options: InviteOptions) => {
      const ids = [...ticked];
      // The new candidate first: a taken email stops everything before any invitation goes out.
      const added = adding ? (await createCandidate({ name: name.trim(), email: email.trim(), extraTime })).id : undefined;
      if (added) ids.push(added);
      let sent = 0;
      try {
        for (const id of ids) {
          await inviteCandidate(id, projectId, options);
          sent++;
        }
      } catch (e) {
        // The new candidate goes again if their invitation didn't, so trying again doesn't meet "email already taken".
        if (added && sent < ids.length) await deleteCandidate(added).catch(() => {});
        if (sent === 0) throw e;
        return { sent, problem: `${people(sent)} invited, then an invitation failed: ${(e as Error).message}` };
      }
      return { sent, problem: undefined };
    },
    onSuccess: ({ sent, problem }) => onDone(`${people(sent)} invited to ${projectName}.`, problem),
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (adding && !name.trim()) return setError("Enter the new candidate's name.");
    if (adding && !email.trim()) return setError("Enter the new candidate's email.");
    if (!adding && ticked.size === 0) return setError("Tick a candidate or add a new one.");
    const options = inviteOptionsOf(start);
    if (typeof options === "string") return setError(options);
    setError(undefined);
    send.mutate(options);
  };

  const toggle = (id: string) =>
    setTicked((t) => {
      const next = new Set(t);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const needle = filter.trim().toLowerCase();
  const listed = candidates.filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.email.toLowerCase().includes(needle));
  const count = ticked.size + (adding ? 1 : 0);

  return (
    <Dialog open title={`Invite candidates to ${projectName}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        {candidates.length > 0 && (
          <fieldset className="tf">
            <legend>Your candidates</legend>
            {candidates.length > 6 && (
              <input type="search" aria-label="Filter candidates" placeholder="Filter by name or email" value={filter} onChange={(e) => setFilter(e.target.value)} />
            )}
            <div className="pick">
              {listed.map((c) => (
                <label key={c.id} className="row">
                  <input type="checkbox" checked={ticked.has(c.id)} onChange={() => toggle(c.id)} />
                  <span>
                    {c.name} <span className="muted">{c.email}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <fieldset className="tf">
          <legend>New candidate</legend>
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
        </fieldset>
        <StartOptions form={start} onChange={setStart} />
        <p className="hint">Each candidate gets an email with a personal link to this project only.</p>
        <FormError message={error} />
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>Cancel</button>
          <button className="btn filled" type="submit" disabled={send.isPending}>
            {count > 1 ? `Invite ${count}` : "Invite"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
