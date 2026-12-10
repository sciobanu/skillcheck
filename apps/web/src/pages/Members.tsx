import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { changeRole, getMembers, inviteMember, removeMember, transferOwnership, type Member } from "../api";
import { useMe } from "../shell/useMe";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { MenuButton, initials, type MenuItem } from "../ui/MenuButton";
import { Toast, type ToastMessage } from "../ui/Toast";
import { Field, FormError } from "./AuthCard";
import { ROLE_LABEL } from "./roles";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "3 Nov 2026" */
const joined = (iso: string) => {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

type Asking = { title: string; text: string; confirmLabel: string; danger?: boolean; onConfirm: () => void };

export function Members() {
  const qc = useQueryClient();
  const me = useMe().data!;
  const workspaceId = me.currentWorkspaceId;
  const workspace = me.workspaces.find((w) => w.id === workspaceId);
  const myRole = workspace?.role ?? "member";
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [message, setMessage] = useState<ToastMessage | null>(null);

  const members = useQuery({ queryKey: ["members", workspaceId], queryFn: getMembers });
  const refresh = () => qc.invalidateQueries();
  const tell = (text: string) => setMessage({ text, at: Date.now(), tone: "success" });

  const invite = useMutation({
    mutationFn: (invited: string) => inviteMember(invited),
    onSuccess: (_r, invited) => {
      setSent(invited);
      setEmail("");
    },
  });
  const remove = useMutation({
    mutationFn: ({ userId }: { userId: string; name: string }) => removeMember(userId),
    onSuccess: (_r, v) => {
      void refresh();
      if (v.userId !== me.user.id) tell(`${v.name} was removed from the organization.`);
    },
  });
  const handOver = useMutation({
    mutationFn: ({ userId }: { userId: string; name: string }) => transferOwnership(userId),
    onSuccess: (_r, v) => {
      void refresh();
      tell(`${v.name} is now the owner.`);
    },
  });
  const setRole = useMutation({
    mutationFn: changeRole,
    onSuccess: (_r, v) => {
      void refresh();
      tell(`${members.data?.find((m) => m.userId === v.userId)?.name ?? "The member"} is now ${v.role === "admin" ? "an admin" : "a member"}.`);
    },
  });
  const error = remove.error ?? handOver.error ?? setRole.error ?? members.error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSent(null);
    invite.mutate(email);
  };

  const menuFor = (m: Member): MenuItem[] => {
    if (m.userId === me.user.id) {
      if (m.role === "owner") return [];
      return [
        {
          label: "Leave",
          danger: true,
          onSelect: () =>
            setAsking({ title: "Leave organization", text: "Leave this organization?", confirmLabel: "Leave", danger: true, onConfirm: () => remove.mutate({ userId: m.userId, name: m.name }) }),
        },
      ];
    }
    if (myRole === "member" || m.role === "owner") return [];
    const items: MenuItem[] = [
      m.role === "admin"
        ? { label: "Make member", onSelect: () => setRole.mutate({ userId: m.userId, role: "member" }) }
        : { label: "Make admin", onSelect: () => setRole.mutate({ userId: m.userId, role: "admin" }) },
    ];
    if (myRole === "owner")
      items.push({
        label: "Make owner",
        onSelect: () =>
          setAsking({
            title: "Make owner",
            text: `Make ${m.name} the owner? You will become an admin.`,
            confirmLabel: "Make owner",
            onConfirm: () => handOver.mutate({ userId: m.userId, name: m.name }),
          }),
      });
    items.push({
      label: "Remove",
      danger: true,
      onSelect: () =>
        setAsking({
          title: "Remove member",
          text: `Remove ${m.name} from this organization?`,
          confirmLabel: "Remove",
          danger: true,
          onConfirm: () => remove.mutate({ userId: m.userId, name: m.name }),
        }),
    });
    return items;
  };

  return (
    <>
      <div className="ph">
        <div>
          <h1>Members</h1>
          <p className="muted">People who can manage projects and candidates in {workspace?.name}.</p>
        </div>
      </div>
      <FormError message={error?.message} />
      <section aria-labelledby="members-h">
        <h2 id="members-h" className="mh">
          Members <span className="muted">· {members.data?.length ?? 0}</span>
        </h2>
        <div className="card flush">
          <table>
            <caption className="visually-hidden">Organization members</caption>
            <thead>
              <tr><th>Member</th><th>Role</th><th>Joined</th><th className="act"><span className="visually-hidden">Actions</span></th></tr>
            </thead>
            <tbody>
              {members.data?.map((m) => {
                const items = menuFor(m);
                return (
                  <tr key={m.userId}>
                    <td>
                      <div className="row">
                        <span className="av s" aria-hidden="true">{initials(m.name)}</span>
                        <div>
                          <div className="mem-name">
                            {m.name}
                            {m.userId === me.user.id && <span className="muted"> (you)</span>}
                          </div>
                          <div className="muted mem-mail">{m.email}</div>
                        </div>
                      </div>
                    </td>
                    <td><span className={`role-pill ${m.role}`}>{ROLE_LABEL[m.role]}</span></td>
                    <td className="muted">{joined(m.joinedAt)}</td>
                    <td className="act">
                      {items.length > 0 && <MenuButton variant="icon" icon="more_vert" label={`Actions for ${m.name}`} items={items} align="end" />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <form className="card" onSubmit={submit}>
        <h2>Invite a colleague</h2>
        <FormError message={invite.error?.message} />
        {sent && <p role="status">Invitation sent to {sent}.</p>}
        <Field label="Email" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="btn filled" type="submit" disabled={invite.isPending}>Send invitation</button>
      </form>
      {asking && <ConfirmDialog {...asking} onClose={() => setAsking(null)} />}
      <Toast message={message} />
    </>
  );
}
