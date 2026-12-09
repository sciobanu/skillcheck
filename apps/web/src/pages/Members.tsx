import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { getMembers, inviteMember, removeMember, transferOwnership } from "../api";
import { useMe } from "../shell/useMe";
import { Field, FormError } from "./AuthCard";

export function Members() {
  const qc = useQueryClient();
  const me = useMe().data!;
  const workspaceId = me.currentWorkspaceId;
  const isOwner = me.workspaces.find((w) => w.id === workspaceId)?.isOwner ?? false;
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);

  const members = useQuery({ queryKey: ["members", workspaceId], queryFn: getMembers });
  const refresh = () => qc.invalidateQueries();

  const invite = useMutation({
    mutationFn: inviteMember,
    onSuccess: (_r, invited) => {
      setSent(invited);
      setEmail("");
    },
  });
  const remove = useMutation({ mutationFn: removeMember, onSuccess: refresh });
  const handOver = useMutation({ mutationFn: transferOwnership, onSuccess: refresh });
  const error = remove.error ?? handOver.error ?? members.error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSent(null);
    invite.mutate(email);
  };

  return (
    <>
      <h1>Members</h1>
      <FormError message={error?.message} />
      <div className="card">
        <table>
          <caption className="visually-hidden">Workspace members</caption>
          <thead>
            <tr><th>Name</th><th>Email</th><th>Role</th><th><span className="visually-hidden">Actions</span></th></tr>
          </thead>
          <tbody>
            {members.data?.map((m) => (
              <tr key={m.userId}>
                <td>{m.name}</td>
                <td>{m.email}</td>
                <td>{m.isOwner ? "Owner" : "Member"}</td>
                <td>
                  <div className="row end">
                    {isOwner && !m.isOwner && (
                      <>
                        <button
                          className="btn text"
                          type="button"
                          disabled={handOver.isPending}
                          onClick={() => window.confirm(`Make ${m.name} the owner? You will become a regular member.`) && handOver.mutate(m.userId)}
                        >
                          Make owner
                        </button>
                        <button
                          className="btn text danger"
                          type="button"
                          disabled={remove.isPending}
                          onClick={() => window.confirm(`Remove ${m.name} from this workspace?`) && remove.mutate(m.userId)}
                        >
                          Remove
                        </button>
                      </>
                    )}
                    {!isOwner && m.userId === me.user.id && (
                      <button
                        className="btn text danger"
                        type="button"
                        disabled={remove.isPending}
                        onClick={() => window.confirm("Leave this workspace?") && remove.mutate(m.userId)}
                      >
                        Leave workspace
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isOwner && (
        <form className="card" onSubmit={submit}>
          <h2>Invite a colleague</h2>
          <FormError message={invite.error?.message} />
          {sent && <p role="status">Invitation sent to {sent}.</p>}
          <Field label="Email" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn filled" type="submit" disabled={invite.isPending}>Send invitation</button>
        </form>
      )}
    </>
  );
}
