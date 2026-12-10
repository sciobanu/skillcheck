import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  allowRetake,
  cancelInvitation,
  deleteCandidate,
  eraseCandidate,
  getCandidates,
  getInvitationLink,
  getProjects,
  getUsage,
  resendInvitation,
  type CandidateView,
  type InvitationView,
  type Usage,
} from "../../api";
import { useMe } from "../../shell/useMe";
import { CandidateDialog } from "./CandidateDialog";
import { ImportDialog } from "./ImportDialog";
import { InvitationChip } from "./InvitationChip";
import { candidateStatus, STATUS_LABEL, STATUS_ORDER, type CandidateStatus } from "./status";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";

const TONE: Record<CandidateStatus, string> = {
  in_progress: "pri",
  to_review: "warn",
  expired: "fail",
  invited: "",
  advance: "ok",
  hold: "ter",
  reject: "fail",
  not_invited: "",
};

const monthName = (year: number, monthIndex: number) =>
  new Date(Date.UTC(year, monthIndex, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" });

function UsageLine({ usage }: { usage: Usage }) {
  const [y, m] = usage.month.split("-").map(Number) as [number, number];
  return (
    <>
      <p className="muted">{usage.started} of {usage.cap} candidates started in {monthName(y, m - 1)}</p>
      {usage.reached && (
        <p className="alert" role="alert">
          This month's free limit of {usage.cap} candidates is reached. Invited candidates can't start until 1 {monthName(y, m)};
          anyone who already started can finish.
        </p>
      )}
    </>
  );
}

/** "Delete everything about this email address": the answer is the same whether or not a candidate had it. */
function EraseDialog({ onClose, onErased }: { onClose: () => void; onErased: (email: string) => void }) {
  const [email, setEmail] = useState("");
  const erase = useMutation({ mutationFn: eraseCandidate, onSuccess: (_, sent) => onErased(sent) });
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

export function CandidatesPage() {
  const qc = useQueryClient();
  const workspaceId = useMe().data?.currentWorkspaceId;
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<CandidateStatus | "">("");
  const [asking, setAsking] = useState<{ title: string; text: string; confirmLabel: string; danger?: boolean; onConfirm: () => void } | null>(null);
  const [dialog, setDialog] = useState<{ candidate?: CandidateView } | null>(null);
  const [importing, setImporting] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState<string>();

  const usage = useQuery({ queryKey: ["usage", workspaceId], queryFn: getUsage });
  const candidates = useQuery({ queryKey: ["candidates", workspaceId], queryFn: getCandidates });
  const projects = useQuery({ queryKey: ["projects", workspaceId], queryFn: getProjects });

  const refresh = () => qc.invalidateQueries({ queryKey: ["candidates"] });
  const done = (text: string) => {
    setActionError(undefined);
    setMessage(text);
  };
  const failed = (e: Error) => {
    setMessage("");
    setActionError(e.message);
  };

  const remove = useMutation({
    mutationFn: (c: CandidateView) => deleteCandidate(c.id),
    onSuccess: (_, c) => {
      done(`${c.name} deleted.`);
      void refresh();
    },
    onError: failed,
  });
  const copy = useMutation({
    mutationFn: async (i: InvitationView) => navigator.clipboard.writeText((await getInvitationLink(i.id)).url),
    onSuccess: () => done("Link copied."),
    onError: failed,
  });
  const resend = useMutation({
    mutationFn: ({ invitation }: { invitation: InvitationView; candidate: CandidateView }) => resendInvitation(invitation.id),
    onSuccess: (_, { candidate }) => {
      done(`Email sent to ${candidate.email}.`);
      void refresh();
    },
    onError: failed,
  });
  const cancel = useMutation({
    mutationFn: (i: InvitationView) => cancelInvitation(i.id),
    onSuccess: () => {
      done("Invitation cancelled.");
      void refresh();
    },
    onError: failed,
  });
  const retake = useMutation({
    mutationFn: ({ invitation }: { invitation: InvitationView; candidate: CandidateView }) => allowRetake(invitation.id),
    onSuccess: (_, { invitation, candidate }) => {
      done(`${candidate.name} can take ${invitation.projectName} again.`);
      void refresh();
      void qc.invalidateQueries({ queryKey: ["usage"] });
    },
    onError: failed,
  });
  const busy = remove.isPending || copy.isPending || resend.isPending || cancel.isPending || retake.isPending;

  const needle = search.trim().toLowerCase();
  const all = candidates.data ?? [];
  const shown = all.filter(
    (c) =>
      (!needle || c.name.toLowerCase().includes(needle) || c.email.toLowerCase().includes(needle)) &&
      (!statusFilter || candidateStatus(c).status === statusFilter),
  );
  const invitable = (projects.data ?? []).filter((p) => !p.archived && p.assessment);

  return (
    <>
      <div className="ph">
        <div>
          <h1>Candidates</h1>
          <p className="muted">Add the people you want to assess and invite them to projects. Each invitation emails a personal link.</p>
        </div>
        <div className="row">
          <button className="btn text danger" type="button" onClick={() => setErasing(true)}>Delete by email</button>
          <button className="btn outlined" type="button" onClick={() => setImporting(true)}>Import CSV</button>
          <button className="fab" type="button" onClick={() => setDialog({})}>
            <span className="ms" aria-hidden="true">add</span>New candidate
          </button>
        </div>
      </div>
      {usage.data && <UsageLine usage={usage.data} />}
      <p role="status" className="notice">{message}</p>
      {actionError && <p className="alert" role="alert">{actionError}</p>}
      {candidates.isError && <p className="alert" role="alert">{candidates.error.message}</p>}
      {candidates.isPending ? (
        <p role="status">Loading…</p>
      ) : all.length === 0 ? (
        !candidates.isError && (
          <div className="empty">
            <span className="ms" aria-hidden="true">group</span>
            <p className="muted">No candidates yet. Add one, or import a CSV file.</p>
          </div>
        )
      ) : (
        <>
          <div className="row">
            <label className="tf">
              <input
                type="search"
                aria-label="Search candidates"
                placeholder="Search by name or email"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as CandidateStatus | "")}>
              <option value="">Any status</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>{STATUS_LABEL[s]}</option>
              ))}
            </select>
          </div>
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Status</th>
                <th>Extra time</th>
                <th>Invitations</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const st = candidateStatus(c);
                return (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>{c.email}</td>
                  <td>
                    <span className={`chip ${TONE[st.status]}`.trim()} title={st.title}>{st.label}</span>
                  </td>
                  <td>{c.extraTime ? `+${c.extraTime}%` : "—"}</td>
                  <td>
                    <span className="chips">
                      {c.invitations.map((i) => (
                        <InvitationChip
                          key={i.id}
                          invitation={i}
                          disabled={busy}
                          onCopy={() => copy.mutate(i)}
                          onResend={() => resend.mutate({ invitation: i, candidate: c })}
                          onRetake={() =>
                            setAsking({
                              title: "Allow retake",
                              text: `Allow ${c.name} to take ${i.projectName} again? The earlier attempt is kept and the new one counts as a candidate this month.`,
                              confirmLabel: "Allow retake",
                              onConfirm: () => retake.mutate({ invitation: i, candidate: c }),
                            })
                          }
                          onCancel={() =>
                            setAsking({
                              title: "Cancel invitation",
                              text: `Cancel ${i.projectName} for ${c.name}? The link stops working.`,
                              confirmLabel: "Cancel invitation",
                              danger: true,
                              onConfirm: () => cancel.mutate(i),
                            })
                          }
                        />
                      ))}
                    </span>
                  </td>
                  <td>
                    <button className="btn text" type="button" onClick={() => setDialog({ candidate: c })}>Edit</button>
                    <button
                      className="btn text danger"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setAsking({
                          title: "Delete candidate",
                          text: `Delete ${c.name}? Their invitations and results are deleted, and their links stop working.`,
                          confirmLabel: "Delete",
                          danger: true,
                          onConfirm: () => remove.mutate(c),
                        })
                      }
                    >
                      Delete
                    </button>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {erasing && (
        <EraseDialog
          onClose={() => setErasing(false)}
          onErased={(email) => {
            setErasing(false);
            done(`Everything about ${email} is deleted.`);
            void refresh();
          }}
        />
      )}
      {asking && <ConfirmDialog {...asking} onClose={() => setAsking(null)} />}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImported={() => {
            void refresh();
            void qc.invalidateQueries({ queryKey: ["usage"] });
          }}
        />
      )}
      {dialog && (
        <CandidateDialog
          candidate={dialog.candidate}
          projects={invitable}
          onClose={() => setDialog(null)}
          onSaved={(notice) => {
            setDialog(null);
            if (notice) failed(new Error(notice));
            void refresh();
            void qc.invalidateQueries({ queryKey: ["usage"] });
          }}
        />
      )}
    </>
  );
}
