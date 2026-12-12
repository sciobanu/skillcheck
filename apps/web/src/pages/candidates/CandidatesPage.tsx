import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  allowRetake,
  cancelInvitation,
  deleteCandidate,
  getCandidates,
  getInvitationLink,
  getProjects,
  getUsage,
  resendInvitation,
  startInvitation,
  type CandidateView,
  type InvitationView,
  type Usage,
} from "../../api";
import { useMe } from "../../shell/useMe";
import { CandidateDialog } from "./CandidateDialog";
import { InvitationChip } from "./InvitationChip";
import { candidateStatus, STATUS_LABEL, type CandidateStatus } from "./status";
import { downloadCandidatesCsv } from "./csv";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { EraseDialog } from "./EraseDialog";
import { writeClipboardText } from "../../ui/clipboard";
import { Icon } from "../../ui/Icon";
import { Toast, type ToastMessage } from "../../ui/Toast";
import { initials, MenuButton, type MenuItem } from "../../ui/MenuButton";
import { dmy } from "../members/dates";

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

const PILL: Record<CandidateStatus, string> = {
  not_invited: "s-not",
  invited: "s-inv",
  in_progress: "s-prog",
  expired: "s-exp",
  waiting: "s-wait",
  to_review: "s-rev",
  advance: "s-adv",
  hold: "s-hold",
  reject: "s-rej",
};

/** The filter's choices, in the order a candidate moves through them. */
const FILTER_ORDER: CandidateStatus[] = ["not_invited", "invited", "waiting", "in_progress", "expired", "to_review", "advance", "hold", "reject"];

/** An invitation whose link works: not expired and not submitted. */
const unopened = (i: InvitationView) => i.state === "scheduled" || i.state === "waiting";
const live = (i: InvitationView) => i.state === "invited" || i.state === "not_sent" || i.state === "in_progress" || unopened(i);

const monthName = (year: number, monthIndex: number) =>
  new Date(Date.UTC(year, monthIndex, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" });

function UsageMeter({ usage }: { usage: Usage }) {
  const [y, m] = usage.month.split("-").map(Number) as [number, number];
  const pct = usage.cap ? Math.min(100, (usage.started / usage.cap) * 100) : 0;
  return (
    <div className="usage">
      <span>
        {usage.started} of {usage.cap} candidates started in {monthName(y, m - 1)}
        {usage.creditsUsed > 0 && ` + ${usage.creditsUsed} with credits`}
        {usage.credits > 0 && ` · ${usage.credits} ${usage.credits === 1 ? "credit" : "credits"} left`}
      </span>
      <span className="ubar" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

function LimitNotice({ usage }: { usage: Usage }) {
  const [y, m] = usage.month.split("-").map(Number) as [number, number];
  return (
    <p className="alert" role="alert">
      This month's free limit of {usage.cap} candidates is reached{usage.creditsUsed > 0 && " and your credits are used up"}. Invited
      candidates can't start until 1 {monthName(y, m)};
      anyone who already started can finish.
    </p>
  );
}

export function CandidatesPage() {
  const qc = useQueryClient();
  const workspaceId = useMe().data?.currentWorkspaceId;
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<CandidateStatus | "">("");
  const [asking, setAsking] = useState<{ title: string; text: string; confirmLabel: string; danger?: boolean; go?: boolean; onConfirm: () => void } | null>(null);
  const [dialog, setDialog] = useState<{ candidate?: CandidateView } | null>(null);
  const [erasing, setErasing] = useState(false);
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const [actionError, setActionError] = useState<string>();

  const usage = useQuery({ queryKey: ["usage", workspaceId], queryFn: getUsage });
  const candidates = useQuery({ queryKey: ["candidates", workspaceId], queryFn: getCandidates });
  const projects = useQuery({ queryKey: ["projects", workspaceId], queryFn: getProjects });

  const refresh = () => qc.invalidateQueries({ queryKey: ["candidates"] });
  const done = (text: string) => {
    setActionError(undefined);
    setMessage({ text, at: Date.now() });
  };
  const failed = (e: Error) => {
    setMessage(null);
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
  // The clipboard write starts in the click itself (Safari allows it only inside the user's gesture), so the mutation
  // only waits for it.
  const copy = useMutation({
    mutationFn: (writing: Promise<void>) => writing,
    onSuccess: () => done("Invitation link copied"),
    onError: failed,
  });
  const copyLink = (i: InvitationView) => copy.mutate(writeClipboardText(() => getInvitationLink(i.id).then((l) => l.url)));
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
  const start = useMutation({
    mutationFn: ({ invitation }: { invitation: InvitationView; candidate: CandidateView }) => startInvitation(invitation.id),
    onSuccess: (_, { candidate }) => {
      done(`Started. ${firstName(candidate.name)} can begin now.`);
      void refresh();
    },
    onError: failed,
  });
  const busy = remove.isPending || copy.isPending || resend.isPending || cancel.isPending || retake.isPending || start.isPending;

  const needle = search.trim().toLowerCase();
  const all = candidates.data ?? [];
  const statusOf = new Map(all.map((c) => [c.id, candidateStatus(c).status]));
  const shown = all.filter(
    (c) =>
      (!needle || c.name.toLowerCase().includes(needle) || c.email.toLowerCase().includes(needle)) &&
      (!statusFilter || statusOf.get(c.id) === statusFilter),
  );
  // Only active projects take invitations.
  const invitable = (projects.data ?? []).filter((p) => p.status === "active");

  const filterItems: MenuItem[] = [
    { label: "All", checked: !statusFilter, count: all.length, onSelect: () => setStatusFilter("") },
    ...FILTER_ORDER.map((s) => ({
      label: STATUS_LABEL[s],
      checked: statusFilter === s,
      count: all.filter((c) => statusOf.get(c.id) === s).length,
      onSelect: () => setStatusFilter(s),
    })),
  ];

  const rowItems = (c: CandidateView): MenuItem[] => {
    const many = c.invitations.length > 1;
    return [
      ...(c.invitations.length ? [{ label: "Invite to another project", icon: "send" as const, onSelect: () => setDialog({ candidate: c }) }] : []),
      ...c.invitations.filter(unopened).map((i) => ({
        label: `${i.state === "scheduled" ? "Start now" : "Start"}${many ? `: ${i.projectName}` : ""}`,
        icon: "play_arrow" as const,
        disabled: busy,
        onSelect: () => {
          const first = firstName(c.name);
          setAsking({
            title: "Start the assessment",
            text:
              `Start the ${i.projectName} assessment for ${c.name}? ${first} can begin as soon as they refresh their page. ` +
              `Vettora doesn't send an email: tell ${first} yourself that the assessment has started. ` +
              `The link expires on ${dmy(new Date(i.expiresAt))}, as set in the invite.`,
            confirmLabel: "Start",
            go: true,
            onConfirm: () => start.mutate({ invitation: i, candidate: c }),
          });
        },
      })),
      ...c.invitations.map((i) => ({
        label: many ? `Resend invitation for ${i.projectName}` : "Resend invitation",
        icon: "mail" as const,
        disabled: busy,
        onSelect: () => resend.mutate({ invitation: i, candidate: c }),
      })),
      ...c.invitations
        .filter((i) => i.state === "submitted" && i.retakesLeft === 0)
        .map((i) => ({
          label: many ? `Allow retake for ${i.projectName}` : "Allow retake",
          icon: "restart_alt" as const,
          disabled: busy,
          onSelect: () =>
            setAsking({
              title: "Allow retake",
              text: `Allow ${c.name} to take ${i.projectName} again? The earlier attempt is kept and the new one counts as a candidate this month.`,
              confirmLabel: "Allow retake",
              onConfirm: () => retake.mutate({ invitation: i, candidate: c }),
            }),
        })),
      { label: "Edit", icon: "pencil", onSelect: () => setDialog({ candidate: c }) },
      { separator: true },
      ...c.invitations.map((i) => ({
        label: many ? `Cancel ${i.projectName}` : "Cancel invitation",
        icon: "cancel" as const,
        danger: true,
        disabled: busy,
        onSelect: () =>
          setAsking({
            title: "Cancel invitation",
            text: `Cancel ${i.projectName} for ${c.name}? The link stops working.`,
            confirmLabel: "Cancel invitation",
            danger: true,
            onConfirm: () => cancel.mutate(i),
          }),
      })),
      {
        label: "Delete",
        icon: "trash",
        danger: true,
        disabled: busy,
        onSelect: () =>
          setAsking({
            title: "Delete candidate",
            text: `Delete ${c.name}? Their invitations and results are deleted, and their links stop working.`,
            confirmLabel: "Delete",
            danger: true,
            onConfirm: () => remove.mutate(c),
          }),
      },
    ];
  };

  const copyButton = (c: CandidateView) => {
    const links = c.invitations.filter(live);
    if (links.length === 0) return null;
    if (links.length === 1)
      return (
        <button
          type="button"
          className="icon-btn"
          aria-label="Copy invitation link"
          title="Copy invitation link"
          disabled={busy}
          onClick={() => copyLink(links[0]!)}
        >
          <Icon name="link" />
        </button>
      );
    return (
      <MenuButton
        variant="icon"
        icon="link"
        label="Copy invitation link"
        ariaLabel="Copy invitation link"
        align="end"
        items={links.map((i) => ({ label: i.projectName, icon: "folder", disabled: busy, onSelect: () => copyLink(i) }))}
      />
    );
  };

  return (
    <>
      <div className="ph">
        <div>
          <h1>Candidates</h1>
          <p className="muted">Add the people you want to assess and invite them to projects. Each invitation emails a personal link.</p>
        </div>
        <div className="row">
          <button className="btn outlined" type="button" disabled={shown.length === 0} onClick={() => downloadCandidatesCsv(shown)}>
            <Icon name="download" />Download CSV
          </button>
          <button className="btn filled" type="button" onClick={() => setDialog({})}>
            <Icon name="user_plus" />New candidate
          </button>
          <MenuButton
            variant="icon"
            icon="more_vert"
            label="More"
            ariaLabel="More"
            align="end"
            items={[{ label: "Delete by email…", icon: "eraser", danger: true, onSelect: () => setErasing(true) }]}
          />
        </div>
      </div>
      <div className="filters cbar">
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Search candidates"
            placeholder="Search by name or email"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <MenuButton icon="filter" label={`Status: ${statusFilter ? STATUS_LABEL[statusFilter] : "All"}`} items={filterItems} />
        {usage.data && <UsageMeter usage={usage.data} />}
      </div>
      {usage.data?.reached && <LimitNotice usage={usage.data} />}
      <Toast message={message} />
      {actionError && <p className="alert" role="alert">{actionError}</p>}
      {candidates.isError && <p className="alert" role="alert">{candidates.error.message}</p>}
      {candidates.isPending ? (
        <p role="status">Loading…</p>
      ) : all.length === 0 ? (
        !candidates.isError && (
          <div className="empty">
            <Icon name="group" />
            <p className="muted">No candidates yet. Add one, then invite them to a project.</p>
          </div>
        )
      ) : (
        <div className="ctable">
          <table>
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Status</th>
                <th>Project</th>
                <th>Extra time</th>
                <th className="ra-h">Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const st = candidateStatus(c);
                return (
                  <tr key={c.id}>
                    <td>
                      <div className="who">
                        <span className="av s" aria-hidden="true">{initials(c.name)}</span>
                        <span>
                          <b>{c.name}</b>
                          <span className="muted">{c.email}</span>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span data-testid="status" className={`st ${PILL[st.status]}`} title={st.title}>{st.label}</span>
                    </td>
                    <td>
                      {c.invitations.length ? (
                        <span className="chips">
                          {c.invitations.map((i) => (
                            <InvitationChip key={i.id} invitation={i} />
                          ))}
                        </span>
                      ) : (
                        <button className="btn outlined invite" type="button" onClick={() => setDialog({ candidate: c })}>
                          <Icon name="send" />Invite
                        </button>
                      )}
                    </td>
                    <td>{c.extraTime ? `+${c.extraTime}%` : <span className="muted">—</span>}</td>
                    <td>
                      <div className="ra">
                        {copyButton(c)}
                        <MenuButton variant="icon" icon="more_vert" label={`Actions for ${c.name}`} ariaLabel={`Actions for ${c.name}`} align="end" items={rowItems(c)} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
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
