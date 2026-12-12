import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { changeInvitationStart, type InvitationView, type StartChoice } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";
import { localDate, StartChoiceFields, startChoiceOf, type StartForm } from "../candidates/StartOptions";

const pad = (n: number) => String(n).padStart(2, "0");

/** Changes when an invitation that hasn't opened yet opens. No email goes out. Mounted only while open. */
export function ChangeStartDialog({
  invitation,
  candidateName,
  onClose,
  onDone,
}: {
  invitation: InvitationView;
  candidateName: string;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [form, setForm] = useState<Pick<StartForm, "mode" | "date" | "time">>(() => {
    if (invitation.state === "scheduled" && invitation.opensAt) {
      const d = new Date(invitation.opensAt);
      return { mode: "at", date: localDate(invitation.opensAt), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
    }
    return { mode: "manual", date: localDate(Date.now() + 24 * 3600 * 1000), time: "09:00" };
  });
  const [error, setError] = useState<string>();

  const save = useMutation({
    mutationFn: (start: StartChoice) => changeInvitationStart(invitation.id, start),
    onSuccess: (_, start) =>
      onDone(start.mode === "now" ? `Started. ${candidateName} can begin now.` : `Start changed for ${candidateName}.`),
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const start = startChoiceOf(form);
    if (typeof start === "string") return setError(start);
    setError(undefined);
    save.mutate(start);
  };

  return (
    <Dialog open title="Change when they can start" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <StartChoiceFields form={form} onChange={(p) => setForm((f) => ({ ...f, ...p }))} />
        <p className="hint">No email goes out. Use Resend invitation to send one with the new start.</p>
        <FormError message={error} />
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>Cancel</button>
          <button className="btn filled" type="submit" disabled={save.isPending}>Save</button>
        </div>
      </form>
    </Dialog>
  );
}
