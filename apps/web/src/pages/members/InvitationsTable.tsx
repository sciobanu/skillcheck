import type { MemberInvitation, Role } from "../../api";
import { Icon } from "../../ui/Icon";
import { MenuButton } from "../../ui/MenuButton";
import { ROLE_LABEL } from "../roles";
import { dm, dmy } from "./dates";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Owners and admins act on every invitation; members only on member-role ones they sent. */
const canAct = (i: MemberInvitation, me: { id: string; role: Role }) =>
  me.role !== "member" || (i.invitedBy.id === me.id && i.role === "member");

export function InvitationsTable({
  invitations,
  me,
  onCopy,
  onResend,
  onCancel,
}: {
  invitations: MemberInvitation[];
  me: { id: string; role: Role };
  onCopy: (i: MemberInvitation) => void;
  onResend: (i: MemberInvitation) => void;
  onCancel: (i: MemberInvitation) => void;
}) {
  const now = Date.now();
  return (
    <section aria-labelledby="inv-h">
      <h2 id="inv-h" className="mh">
        Invitations <span className="muted">· {invitations.length}</span>
      </h2>
      <p className="muted small inv-hint">Sent but not accepted yet. An invitation link works for 7 days.</p>
      <div className="card flush">
        <table>
          <caption className="visually-hidden">Pending invitations</caption>
          <thead>
            <tr><th>Email</th><th>Role</th><th>Invited</th><th>Expires</th><th className="act"><span className="visually-hidden">Actions</span></th></tr>
          </thead>
          <tbody>
            {invitations.map((i) => {
              const expiry = new Date(i.expiresAt);
              // The server reports a never-sent invitation as not sent even after it ran out; show it as expired.
              const expired = i.state === "expired" || expiry.getTime() < now;
              const notSent = i.state === "not_sent" && !expired;
              const days = Math.max(1, Math.ceil((expiry.getTime() - now) / DAY_MS));
              const allowed = canAct(i, me);
              return (
                <tr key={i.id}>
                  <td>
                    <div className="row">
                      <span className="av s dashed" aria-hidden="true"><Icon name="mail" /></span>
                      <span className="mem-name">{i.email}</span>
                    </div>
                  </td>
                  <td><span className={`role-pill ${i.role}`}>{ROLE_LABEL[i.role]}</span></td>
                  <td className="muted">
                    {i.sentAt ? `Invited ${dmy(new Date(i.sentAt))}` : <span className="chip warn s">Not sent</span>}
                    <br />
                    <span className="small">by {i.invitedBy.name}</span>
                  </td>
                  <td>
                    {expired ? (
                      <span className="chip fail"><Icon name="timer" />Expired {dm(expiry)}</span>
                    ) : (
                      <>
                        {dmy(expiry)}
                        <br />
                        <span className="small muted">in {days} {days === 1 ? "day" : "days"}</span>
                      </>
                    )}
                  </td>
                  <td className="act">
                    {allowed && (
                      <div className="ra">
                        {(expired || notSent) && <button type="button" className="btn outlined inv-resend" onClick={() => onResend(i)}>Resend</button>}
                        {!expired && (
                          <button type="button" className="icon-btn" aria-label={`Copy invitation link for ${i.email}`} onClick={() => onCopy(i)}>
                            <Icon name="link" />
                          </button>
                        )}
                        <MenuButton
                          variant="icon"
                          icon="more_vert"
                          label={`More actions for ${i.email}`}
                          align="end"
                          items={[
                            ...(expired || notSent ? [] : [{ label: "Resend", onSelect: () => onResend(i) }]),
                            { label: "Cancel invitation", danger: true, onSelect: () => onCancel(i) },
                          ]}
                        />
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
