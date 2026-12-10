import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { inviteMember } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { Field, FormError } from "../AuthCard";
import { dmy } from "./dates";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const ROLES = [
  { id: "member", name: "Member", text: "Creates projects, invites candidates and reviews their results." },
  { id: "admin", name: "Admin", text: "Everything a member can do, plus inviting and removing members and changing the organization settings." },
] as const;

export type Sent = { email: string; link: string; emailSent: boolean };

/** The invite dialog. Render it only while open. Members may invite as Member only, so they get no role choice. */
export function InviteDialog({
  organization,
  canInviteAdmins,
  onSent,
  onClose,
}: {
  organization: string | undefined;
  canInviteAdmins: boolean;
  onSent: (sent: Sent) => void;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [until] = useState(() => dmy(new Date(Date.now() + WEEK_MS)));

  const send = useMutation({
    mutationFn: (b: { email: string; role: "member" | "admin" }) => inviteMember(b.email, b.role),
    onSuccess: (r, b) => {
      onSent({ email: b.email, link: r.link, emailSent: r.emailSent });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate({ email, role: canInviteAdmins ? role : "member" });
  };

  return (
    <Dialog open title="Invite a member" onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">They get an email with a link to join {organization}.</p>
        <FormError message={send.error?.message} />
        <Field label="Email" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
        {canInviteAdmins ? (
          <fieldset className="tf">
            <legend>Role</legend>
            {ROLES.map((r) => (
              <label key={r.id} className={`role-card${role === r.id ? " on" : ""}`}>
                <input type="radio" name="role" value={r.id} checked={role === r.id} onChange={() => setRole(r.id)} />
                <span>
                  <b>{r.name}</b>
                  <span>{r.text}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="muted">They join as a member.</p>
        )}
        <p className="invite-until">
          <Icon name="timer" />
          The link works for 7 days, until {until}.
        </p>
        <div className="dlg-act">
          <button type="button" className="btn text" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn filled" disabled={send.isPending}>
            <Icon name="send" />
            Send invitation
          </button>
        </div>
      </form>
    </Dialog>
  );
}
