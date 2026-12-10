import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { eraseCandidate } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";

/**
 * "Delete everything about this email address": the answer is the same whether or not a candidate had it.
 * `erase` defaults to the current workspace's route.
 */
export function EraseDialog({
  onClose,
  onErased,
  erase: eraseFn = eraseCandidate,
}: {
  onClose: () => void;
  onErased: (email: string) => void;
  erase?: (email: string) => Promise<unknown>;
}) {
  const [email, setEmail] = useState("");
  const erase = useMutation({ mutationFn: eraseFn, onSuccess: (_, sent) => onErased(sent) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    erase.mutate(email.trim());
  };
  return (
    <Dialog open title="Delete everything about an email address" onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">
          Deletes the candidate with this email address, with their invitations, answers and decisions. This can't be undone.
          Copies in backups are gone within 30 days.
        </p>
        <label className="tf">
          <span>Email address</span>
          <input type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <FormError message={erase.error?.message} />
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>Cancel</button>
          <button className="btn filled danger" type="submit" disabled={erase.isPending}>Delete everything</button>
        </div>
      </form>
    </Dialog>
  );
}
