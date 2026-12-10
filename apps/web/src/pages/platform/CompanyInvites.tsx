import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  cancelCompanyInvitation,
  getCompanyInvitations,
  inviteCompany,
  resendCompanyInvitation,
  type CompanyInvitation,
} from "../../api";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";
import { Section } from "./Section";

const STATUS: Record<CompanyInvitation["status"], [label: string, pill: string]> = {
  pending: ["Invited", "s-inv"],
  not_sent: ["Not sent", "s-exp"],
  expired: ["Expired", "s-not"],
  joined: ["Joined", "s-adv"],
  cancelled: ["Cancelled", "s-not"],
};
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const open = (i: CompanyInvitation) => i.status === "pending" || i.status === "not_sent" || i.status === "expired";

/** The platform admin's invitations to companies to create their own organization. */
export function CompanyInvites({ onMessage, onError }: { onMessage: (text: string) => void; onError: (text: string) => void }) {
  const qc = useQueryClient();
  const [inviting, setInviting] = useState(false);
  const [cancelling, setCancelling] = useState<CompanyInvitation | null>(null);
  const list = useQuery({ queryKey: ["company-invitations"], queryFn: getCompanyInvitations });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["company-invitations"] });
    void qc.invalidateQueries({ queryKey: ["platform-activity"] });
  };
  const sentText = (i: CompanyInvitation, emailSent: boolean) =>
    emailSent ? `Invitation sent to ${i.email}.` : `The invitation to ${i.companyName} was saved, but the email could not be sent. Try Resend.`;

  const resend = useMutation({
    mutationFn: (i: CompanyInvitation) => resendCompanyInvitation(i.id),
    onSuccess: (r) => {
      (r.emailSent ? onMessage : onError)(sentText(r.invitation, r.emailSent));
      refresh();
    },
    onError: (e: Error) => onError(e.message),
  });
  const cancel = useMutation({
    mutationFn: (i: CompanyInvitation) => cancelCompanyInvitation(i.id),
    onSuccess: (_, i) => {
      setCancelling(null);
      onMessage(`The invitation to ${i.companyName} is cancelled.`);
      refresh();
    },
    onError: (e: Error) => {
      setCancelling(null);
      onError(e.message);
    },
  });
  const busy = resend.isPending || cancel.isPending;
  const rows = list.data ?? [];
  const openCount = rows.filter(open).length;
  const joined = rows.filter((i) => i.status === "joined").length;
  const summary = list.data && (rows.length === 0 ? "None yet" : `${openCount} open · ${joined} joined`);

  return (
    <Section title="Company invitations" summary={summary}>
      <div className="cs-intro">
        <p className="muted">Invite a company to create its own organization. The link fills in their email and company name.</p>
        <button className="btn filled" type="button" onClick={() => setInviting(true)}>
          <Icon name="send" />Invite a company
        </button>
      </div>
      {list.isError && <p className="alert" role="alert">{list.error.message}</p>}
      {rows.length > 0 && (
        <div className="ctable">
          <table aria-label="Company invitations">
            <thead>
              <tr>
                <th>Company</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Sent</th>
                <th className="ra-h">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id}>
                  <td><b>{i.companyName}</b></td>
                  <td>
                    {i.contactName && <>{i.contactName} · </>}
                    <span className="muted">{i.email}</span>
                  </td>
                  <td>
                    <span className={`st ${STATUS[i.status][1]}`}>{STATUS[i.status][0]}</span>
                    {i.status === "pending" && <span className="muted small"> until {day(i.expiresAt)}</span>}
                    {i.status === "joined" && i.acceptedAt && <span className="muted small"> {day(i.acceptedAt)}</span>}
                  </td>
                  <td>{i.sentAt ? day(i.sentAt) : <span className="muted">—</span>}</td>
                  <td>
                    {open(i) && (
                      <div className="ra">
                        <button type="button" className="icon-btn" aria-label={`Resend the invitation to ${i.companyName}`} title="Resend" disabled={busy} onClick={() => resend.mutate(i)}>
                          <Icon name="mail" />
                        </button>
                        <button type="button" className="icon-btn" aria-label={`Cancel the invitation to ${i.companyName}`} title="Cancel" disabled={busy} onClick={() => setCancelling(i)}>
                          <Icon name="cancel" />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.isSuccess && rows.length === 0 && <p className="muted">No company invited yet.</p>}
      {inviting && (
        <InviteCompanyDialog
          onClose={() => setInviting(false)}
          onSent={(i, emailSent) => {
            setInviting(false);
            (emailSent ? onMessage : onError)(sentText(i, emailSent));
            refresh();
          }}
        />
      )}
      {cancelling && (
        <ConfirmDialog
          title="Cancel invitation"
          text={`Cancel the invitation to ${cancelling.companyName}? The link stops working.`}
          confirmLabel="Cancel invitation"
          danger
          onConfirm={() => cancel.mutate(cancelling)}
          onClose={() => setCancelling(null)}
        />
      )}
    </Section>
  );
}

function InviteCompanyDialog({ onClose, onSent }: { onClose: () => void; onSent: (i: CompanyInvitation, emailSent: boolean) => void }) {
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const send = useMutation({
    mutationFn: () => inviteCompany({ companyName: companyName.trim(), contactName: contactName.trim(), email: email.trim() }),
    onSuccess: (r) => onSent(r.invitation, r.emailSent),
    onError: (e: Error) => setError(e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) return setError("Enter the company's name.");
    if (!email.trim()) return setError("Enter the contact's email.");
    setError(undefined);
    send.mutate();
  };
  return (
    <Dialog open title="Invite a company" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <label className="tf">
          <span>Company name</span>
          <input value={companyName} maxLength={100} onChange={(e) => setCompanyName(e.target.value)} />
        </label>
        <label className="tf">
          <span>Contact's first name (optional)</span>
          <input value={contactName} maxLength={60} onChange={(e) => setContactName(e.target.value)} />
        </label>
        <label className="tf">
          <span>Contact's email</span>
          <input type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <p className="hint">They get an email with a link to create the organization. The link works for 7 days.</p>
        <FormError message={error} />
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>Cancel</button>
          <button className="btn filled" type="submit" disabled={send.isPending}>Send invitation</button>
        </div>
      </form>
    </Dialog>
  );
}
