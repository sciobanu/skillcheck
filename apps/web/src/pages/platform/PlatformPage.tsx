import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useMe } from "../../shell/useMe";
import { ApiError, getPlatformCompanies, getPlatformLastWeek, resetCompanyUsage, setCompanyBlocked, type PlatformCompany } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { Activity } from "./Activity";
import { CompanyInvites } from "./CompanyInvites";
import { LastWeek } from "./LastWeek";
import { PlatformUnlock } from "./PlatformUnlock";
import { AllUsers } from "./AllUsers";
import { Section } from "./Section";

/** `2026-12` → `December 2026`. */
const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
};
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
/** A UTC calendar day (activity days), shown as that date wherever the browser is. */
const utcDay = (t: number) =>
  new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The Vettora operator's dashboard: last week's new organizations, projects and candidates, the activity log of
 * every user, and every company with its usage this month, with a reset and a block.
 */
export function PlatformPage() {
  const me = useMe();
  if (me.data && !me.data.platformAdmin) return <Navigate to="/app" replace />;
  if (!me.data) return null;
  const state = me.data.platformMfa;
  if (state === "setup" || state === "code") {
    return (
      <>
        <div className="ph">
          <div>
            <h1>Platform</h1>
          </div>
        </div>
        <PlatformUnlock state={state} />
      </>
    );
  }
  return <Dashboard />;
}

function Dashboard() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState<string>();

  const companies = useQuery({ queryKey: ["platform-companies"], queryFn: getPlatformCompanies });
  const lastWeek = useQuery({ queryKey: ["platform-last-week"], queryFn: getPlatformLastWeek });
  const reset = useMutation({
    mutationFn: (c: PlatformCompany) => resetCompanyUsage(c.id),
    onSuccess: (_, c) => {
      setActionError(undefined);
      setMessage(`${c.name}'s counts were reset.`);
      void qc.invalidateQueries({ queryKey: ["platform-companies"] });
      void qc.invalidateQueries({ queryKey: ["platform-activity"] });
    },
    onError: (e: Error) => {
      setMessage("");
      setActionError(e.message);
    },
  });
  const [toBlock, setToBlock] = useState<PlatformCompany | null>(null);
  const blocking = useMutation({
    mutationFn: ({ c, blocked }: { c: PlatformCompany; blocked: boolean }) => setCompanyBlocked(c.id, blocked),
    onSuccess: (_, { c, blocked }) => {
      setToBlock(null);
      setActionError(undefined);
      setMessage(`${c.name} is ${blocked ? "blocked" : "unblocked"}.`);
      void qc.invalidateQueries({ queryKey: ["platform-companies"] });
      void qc.invalidateQueries({ queryKey: ["platform-activity"] });
    },
    onError: (e: Error) => {
      setToBlock(null);
      setMessage("");
      setActionError(e.message);
    },
  });

  // The code holds for 12 hours: once it lapses, the platform answers 403 and /api/me says to ask again.
  const lapsed = [companies.error, lastWeek.error].some((e) => e instanceof ApiError && e.status === 403);
  useEffect(() => {
    if (lapsed) void qc.invalidateQueries({ queryKey: ["me"] });
  }, [lapsed, qc]);

  const say = (text: string) => {
    setActionError(undefined);
    setMessage(text);
  };
  const fail = (text: string) => {
    setMessage("");
    setActionError(text);
  };
  const all = companies.data ?? [];
  const blockedCount = all.filter((c) => c.blocked && !c.deleted).length;
  const deletedCount = all.filter((c) => c.deleted).length;
  const companySummary =
    companies.data &&
    [`${all.length} ${all.length === 1 ? "company" : "companies"}`, blockedCount && `${blockedCount} blocked`, deletedCount && `${deletedCount} deleted`]
      .filter(Boolean)
      .join(" · ");

  const needle = search.trim().toLowerCase();
  const shown = (companies.data ?? []).filter(
    (c) => !needle || c.name.toLowerCase().includes(needle) || (c.ownerEmail ?? "").toLowerCase().includes(needle),
  );

  return (
    <>
      <div className="ph">
        <div>
          <h1>Platform</h1>
          <p className="muted">What happened on Vettora lately, and every company with its usage this month.</p>
        </div>
      </div>
      <p role="status" className="notice">{message}</p>
      {actionError && <p className="alert" role="alert">{actionError}</p>}
      {lastWeek.isError && <p className="alert" role="alert">{lastWeek.error.message}</p>}
      {lastWeek.data && <LastWeek data={lastWeek.data} />}
      <Activity />
      <CompanyInvites onMessage={say} onError={fail} />
      <Section title="Companies" summary={companySummary}>
      {companies.isError && <p className="alert" role="alert">{companies.error.message}</p>}
      {companies.isPending ? (
        <p role="status">Loading…</p>
      ) : (
        companies.data && (
          <>
            <label className="tf">
              <input
                type="search"
                aria-label="Search companies"
                placeholder="Search by company name or owner email"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <table className="pc-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Status</th>
                  <th>Owner</th>
                  <th>Created</th>
                  <th>Candidates</th>
                  <th>Emails</th>
                  <th>Last active</th>
                  <th className="act">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>
                      {c.deleted ? (
                        <span className="chip s">Deleted</span>
                      ) : c.blocked ? (
                        <span className="chip fail s">Blocked</span>
                      ) : (
                        <span className="chip ok s">Active</span>
                      )}
                    </td>
                    <td>{c.ownerEmail ?? "—"}</td>
                    <td>{day(c.createdAt)}</td>
                    <td>{c.started} / {c.cap}</td>
                    <td>{c.invitesSent} / {c.inviteLimit}</td>
                    <td>{c.lastActiveAt === null ? "—" : utcDay(c.lastActiveAt)}</td>
                    <td className="act">
                      <span className="ab">
                        {c.deleted ? (
                          <span className="tb gap" aria-hidden="true" />
                        ) : (
                          <button
                            className="tb dz"
                            type="button"
                            aria-label="Reset usage"
                            disabled={reset.isPending}
                            onClick={() =>
                              window.confirm(
                                `Reset ${c.name}'s counts for ${monthLabel(c.month)}? Candidates started and invitation emails go back to 0.`,
                              ) && reset.mutate(c)
                            }
                          >
                            <Icon name="restart_alt" />
                          </button>
                        )}
                        {c.deleted ? (
                          <span className="tb gap" aria-hidden="true" />
                        ) : c.blocked ? (
                          <button
                            className="tb ok"
                            type="button"
                            aria-label="Unblock company"
                            disabled={blocking.isPending}
                            onClick={() => blocking.mutate({ c, blocked: false })}
                          >
                            <Icon name="unlock" />
                          </button>
                        ) : (
                          <button className="tb dz" type="button" aria-label="Block company" disabled={blocking.isPending} onClick={() => setToBlock(c)}>
                            <Icon name="lock" />
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )
      )}
      </Section>
      <AllUsers onMessage={say} onError={fail} />
      <Dialog open={toBlock !== null} title={`Block ${toBlock?.name ?? ""}?`} onClose={() => setToBlock(null)}>
        <p>
          No member of {toBlock?.name} can use it while it is blocked. Candidates can still take their
          assessments. Nothing is deleted: unblock it to restore access.
        </p>
        <div className="dlg-act">
          <button type="button" className="btn text" onClick={() => setToBlock(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn filled danger"
            disabled={blocking.isPending}
            onClick={() => toBlock && blocking.mutate({ c: toBlock, blocked: true })}
          >
            Block
          </button>
        </div>
      </Dialog>
    </>
  );
}
