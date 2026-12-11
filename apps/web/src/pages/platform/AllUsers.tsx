import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { deleteUser, getPlatformUsers, resetUserTwoFactor, setUserBlocked, type PlatformUser, type PlatformUserStatus } from "../../api";
import { useMe } from "../../shell/useMe";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";
import { pageWindow } from "../projects/AllProjects";
import { initials, when } from "./Activity";
import { Section } from "./Section";

const STATUS: Record<PlatformUserStatus, [label: string, chip: string]> = {
  active: ["Active", "ok"],
  unverified: ["Email not verified", "warn"],
  blocked: ["Blocked", "fail"],
};
const ROLE = { owner: "Owner", admin: "Admin", member: "Member" } as const;
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

/** Everyone with an account, across all companies: search, a status filter, pages, and block, unblock or delete. */
export function AllUsers({ onMessage, onError }: { onMessage: (text: string) => void; onError: (text: string) => void }) {
  const qc = useQueryClient();
  const me = useMe();
  const [status, setStatus] = useState<PlatformUserStatus | null>(null);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [toBlock, setToBlock] = useState<PlatformUser | null>(null);
  const [toDelete, setToDelete] = useState<PlatformUser | null>(null);
  const [toReset, setToReset] = useState<PlatformUser | null>(null);
  // The search runs once typing pauses.
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  const users = useQuery({
    queryKey: ["platform-users", page, status, q],
    queryFn: () => getPlatformUsers(page, status, q),
    placeholderData: keepPreviousData,
  });
  const data = users.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const from = data ? (data.page - 1) * data.pageSize : 0;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["platform-users"] });
    void qc.invalidateQueries({ queryKey: ["platform-activity"] });
  };

  const blocking = useMutation({
    mutationFn: ({ u, blocked }: { u: PlatformUser; blocked: boolean }) => setUserBlocked(u.id, blocked),
    onSuccess: (_, { u, blocked }) => {
      setToBlock(null);
      onMessage(`${u.name} is ${blocked ? "blocked" : "unblocked"}.`);
      refresh();
    },
    onError: (e: Error) => {
      setToBlock(null);
      onError(e.message);
    },
  });

  const resetting = useMutation({
    mutationFn: (u: PlatformUser) => resetUserTwoFactor(u.id),
    onSuccess: (_, u) => {
      setToReset(null);
      onMessage(`${u.name}'s two-step verification is reset.`);
      refresh();
    },
    onError: (e: Error) => {
      setToReset(null);
      onError(e.message);
    },
  });

  const counts = data?.counts;
  const summary =
    counts &&
    [`${counts.all} ${counts.all === 1 ? "user" : "users"}`, counts.unverified && `${counts.unverified} email not verified`, counts.blocked && `${counts.blocked} blocked`]
      .filter(Boolean)
      .join(" · ");

  const chip = (value: PlatformUserStatus | null, label: string, n: number | undefined) => (
    <button
      key={label}
      type="button"
      className="fc"
      aria-pressed={status === value}
      onClick={() => {
        setStatus(value);
        setPage(1);
      }}
    >
      {label}
      {n !== undefined && ` ${n}`}
    </button>
  );

  return (
    <Section title="All users" summary={summary}>
      <div className="act-bar">
        <label className="tf act-search">
          <input
            type="search"
            aria-label="Search users"
            placeholder="Search by name, email or company"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <span className="fcs" role="group" aria-label="User status">
          {chip(null, "All", counts?.all)}
          {chip("active", "Active", counts?.active)}
          {chip("unverified", "Email not verified", counts?.unverified)}
          {chip("blocked", "Blocked", counts?.blocked)}
        </span>
      </div>
      {users.isError && <p className="alert" role="alert">{users.error.message}</p>}
      {users.isPending ? (
        <p role="status">Loading…</p>
      ) : (
        data && (
          <>
            <table className="ctable act-table pu-table" aria-label="All users">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Companies</th>
                  <th>Status</th>
                  <th>Signed up</th>
                  <th>Last active</th>
                  <th className="act">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((u) => {
                  const self = u.id === me.data?.user.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <span className="who">
                          <span className="av act-av" aria-hidden="true">{initials(u.name || u.email)}</span>
                          <span>
                            <b>{u.name}</b>
                            <span className="muted">{u.email}</span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="pu-cos">
                          {u.companies.map((c) => (
                            <span key={c.id} className="proj">
                              {c.name} <span className="muted">· {ROLE[c.role]}</span>
                            </span>
                          ))}
                          {u.companies.length === 0 && <span className="muted">—</span>}
                        </span>
                      </td>
                      <td>
                        {u.platformAdmin ? (
                          <span className="chip s pri">Platform admin</span>
                        ) : (
                          <span className={`chip s ${STATUS[u.status][1]}`}>{STATUS[u.status][0]}</span>
                        )}
                      </td>
                      <td className="muted">{day(u.createdAt)}</td>
                      <td className="muted">{u.lastSeenAt === null ? "—" : when(u.lastSeenAt)}</td>
                      <td className="act">
                        {self || u.platformAdmin ? (
                          <span className="muted small">{self ? "No actions on yourself" : "—"}</span>
                        ) : (
                          <span className="ab">
                            {u.status === "blocked" ? (
                              <button
                                className="tb ok"
                                type="button"
                                aria-label="Unblock user"
                                disabled={blocking.isPending}
                                onClick={() => blocking.mutate({ u, blocked: false })}
                              >
                                <Icon name="unlock" />
                              </button>
                            ) : (
                              <button className="tb dz" type="button" aria-label="Block user" disabled={blocking.isPending} onClick={() => setToBlock(u)}>
                                <Icon name="lock" />
                              </button>
                            )}
                            {u.twoFactor && (
                              <button className="tb" type="button" aria-label="Reset 2FA" title="Reset 2FA" onClick={() => setToReset(u)}>
                                <Icon name="shield" />
                              </button>
                            )}
                            <button className="tb dz" type="button" aria-label="Delete user" onClick={() => setToDelete(u)}>
                              <Icon name="trash" />
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">No user matches.</td>
                  </tr>
                )}
              </tbody>
            </table>
            <nav aria-label="Pages of users" className="pager">
              <span>{data.total === 0 ? "0 of 0" : `${from + 1}–${from + data.rows.length} of ${data.total}`}</span>
              <span className="pager-b">
                <button type="button" className="icon-btn" aria-label="Previous page" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  <Icon name="arrow_back" />
                </button>
                {pageWindow(pages, page).map((n, i) =>
                  n === null ? (
                    <span key={`gap${i}`} className="pg pg-gap" aria-hidden="true">…</span>
                  ) : (
                    <button
                      key={n}
                      type="button"
                      className="pg"
                      aria-label={`Page ${n}`}
                      aria-current={n === page ? "page" : undefined}
                      onClick={() => setPage(n)}
                    >
                      {n}
                    </button>
                  ),
                )}
                <button type="button" className="icon-btn" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  <Icon name="arrow_forward" />
                </button>
              </span>
            </nav>
          </>
        )
      )}
      <Dialog open={toBlock !== null} title={`Block ${toBlock?.name ?? ""}?`} onClose={() => setToBlock(null)}>
        <p>
          {toBlock?.name} is signed out everywhere and can't sign in while blocked. Their companies keep running and the
          other members are not affected. Unblock them to restore access.
        </p>
        <div className="dlg-act">
          <button type="button" className="btn text" onClick={() => setToBlock(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn filled danger"
            disabled={blocking.isPending}
            onClick={() => toBlock && blocking.mutate({ u: toBlock, blocked: true })}
          >
            Block
          </button>
        </div>
      </Dialog>
      <Dialog open={toReset !== null} title={`Reset ${toReset?.name ?? ""}'s 2FA?`} onClose={() => setToReset(null)}>
        <p>
          Only for someone who lost both their phone and their backup codes, after you checked by email ({toReset?.email}) that it's
          them. Their two-step verification is turned off; an organization that requires it asks them to set it up again.
        </p>
        <div className="dlg-act">
          <button type="button" className="btn text" onClick={() => setToReset(null)}>
            Cancel
          </button>
          <button type="button" className="btn filled danger" disabled={resetting.isPending} onClick={() => toReset && resetting.mutate(toReset)}>
            Reset 2FA
          </button>
        </div>
      </Dialog>
      {toDelete && (
        <DeleteUserDialog
          user={toDelete}
          onClose={() => setToDelete(null)}
          onDeleted={(text) => {
            setToDelete(null);
            onMessage(text);
            refresh();
            void qc.invalidateQueries({ queryKey: ["platform-companies"] });
          }}
        />
      )}
    </Section>
  );
}

function DeleteUserDialog({ user, onClose, onDeleted }: { user: PlatformUser; onClose: () => void; onDeleted: (text: string) => void }) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  // An owner of a company with other members must hand it over first (the server checks again).
  const handOver = user.companies.filter((c) => c.role === "owner" && c.members > 1);
  const alone = user.companies.filter((c) => c.members === 1);
  const shared = user.companies.filter((c) => c.members > 1);
  const send = useMutation({
    mutationFn: () => deleteUser(user.id, typed),
    onSuccess: (r) =>
      onDeleted(
        r.companiesDeleted.length
          ? `${user.name}'s account is deleted, with ${r.companiesDeleted.join(", ")}.`
          : `${user.name}'s account is deleted.`,
      ),
    onError: (e: Error) => setError(e.message),
  });
  const matches = typed.trim().toLowerCase() === user.email.toLowerCase();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!matches) return setError("Type the person's email to confirm.");
    setError(undefined);
    send.mutate();
  };
  return (
    <Dialog open title={`Delete ${user.name}?`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        {handOver.length > 0 ? (
          <p className="alert" role="alert">
            {user.name} is the owner of {handOver.map((c) => c.name).join(", ")}, which has other members. Make another
            member the owner first.
          </p>
        ) : (
          <>
            <p>
              This deletes the account of <b>{user.email}</b>
              {user.companies.length > 0 ? " and removes them from:" : "."}
            </p>
            {user.companies.length > 0 && (
              <ul>
                {user.companies.map((c) => (
                  <li key={c.id}>
                    {c.name} ({ROLE[c.role]}){c.members === 1 && <b> — deleted with them, as its only member</b>}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">
              {alone.length > 0 && (
                <>{alone.map((c) => c.name).join(", ")} {alone.length === 1 ? "is" : "are"} deleted with all {alone.length === 1 ? "its" : "their"} candidates and results. </>
              )}
              {shared.length > 0 && (
                <>In {alone.length > 0 ? "the other companies" : shared.length === 1 ? "the company" : "their companies"}, candidates, results and decisions stay; decisions they made show "Deleted user". </>
              )}
              This can't be undone.
            </p>
            <label className="tf">
              <span>Type the email to confirm</span>
              <input value={typed} maxLength={254} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
            </label>
            <FormError message={error} />
          </>
        )}
        <div className="dlg-act">
          <button className="btn text" type="button" onClick={onClose}>
            Cancel
          </button>
          {handOver.length === 0 && (
            <button className="btn filled danger" type="submit" disabled={send.isPending || !matches}>
              Delete user
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
