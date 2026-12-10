import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { transferOwnership } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";

/** The owner hands the organization over; the password confirms it is them. Closes once it's done. */
export function HandOverDialog({
  member,
  onDone,
  onClose,
}: {
  member: { userId: string; name: string };
  onDone: () => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const handOver = useMutation({
    mutationFn: () => transferOwnership(member.userId, password),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    handOver.mutate();
  };
  return (
    <Dialog open title="Make owner" onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">{`Make ${member.name} the owner? You will become an admin.`}</p>
        <label className="tf">
          <span>Your password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <FormError message={handOver.error?.message} />
        <div className="dlg-act">
          <button type="button" className="btn text" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn filled" disabled={!password || handOver.isPending}>Make owner</button>
        </div>
      </form>
    </Dialog>
  );
}
