import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useMe } from "../../shell/useMe";
import {
  getPlatformCompanies,
  getPlatformFunnel,
  resetCompanyUsage,
  setCompanyBlocked,
  type FunnelCohort,
  type PlatformCompany,
} from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";

/** `2026-12` → `December 2026`. */
const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
};
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
/** A UTC calendar day (sign-up weeks, activity days), shown as that date wherever the browser is. */
const utcDay = (t: number) =>
  new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const FUNNEL_STEPS: [Exclude<keyof FunnelCohort, "week" | "signups">, string][] = [
  ["verified", "Verified"],
  ["firstAssessment", "First assessment"],
  ["firstInvite", "First invitation"],
  ["firstAssessed", "First candidate assessed"],
  ["activeWeek4", "Active in week 4"],
  ["activeWeek8", "Active in week 8"],
  ["deleted", "Deleted"],
];

/** `{n} ({p}%)` of the week's sign-ups; a dash while the week is too young to count. */
function FunnelCell({ n, signups }: { n: number | null; signups: number }) {
  if (n === null) return <td title="Not reached yet">—</td>;
  return <td>{signups ? `${n} (${Math.round((n / signups) * 100)}%)` : n}</td>;
}

/** Spec 5.9: each sign-up week's companies and how far they got. */
function Funnel({ cohorts }: { cohorts: FunnelCohort[] }) {
  return (
    <>
      <h2>Funnel by sign-up week</h2>
      <table>
        <thead>
          <tr>
            <th>Week of</th>
            <th>Sign-ups</th>
            {FUNNEL_STEPS.map(([key, label]) => (
              <th key={key}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((c) => (
            <tr key={c.week}>
              <td>{utcDay(Date.parse(`${c.week}T00:00:00Z`))}</td>
              <td>{c.signups}</td>
              {FUNNEL_STEPS.map(([key]) => (
                <FunnelCell key={key} n={c[key]} signups={c.signups} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** The Vettora operator's dashboard: every company and its usage this month, with a reset and a block. */
export function PlatformPage() {
  const qc = useQueryClient();
  const me = useMe();
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState<string>();

  const companies = useQuery({ queryKey: ["platform-companies"], queryFn: getPlatformCompanies });
  const funnel = useQuery({ queryKey: ["platform-funnel"], queryFn: getPlatformFunnel });
  const reset = useMutation({
    mutationFn: (c: PlatformCompany) => resetCompanyUsage(c.id),
    onSuccess: (_, c) => {
      setActionError(undefined);
      setMessage(`${c.name}'s counts were reset.`);
      void qc.invalidateQueries({ queryKey: ["platform-companies"] });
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
    },
    onError: (e: Error) => {
      setToBlock(null);
      setMessage("");
      setActionError(e.message);
    },
  });

  if (me.data && !me.data.platformAdmin) return <Navigate to="/app" replace />;

  const needle = search.trim().toLowerCase();
  const shown = (companies.data ?? []).filter(
    (c) => !needle || c.name.toLowerCase().includes(needle) || (c.ownerEmail ?? "").toLowerCase().includes(needle),
  );

  return (
    <>
      <div className="ph">
        <div>
          <h1>Platform</h1>
          <p className="muted">Every company on Vettora and its usage this month.</p>
        </div>
      </div>
      <p role="status" className="notice">{message}</p>
      {actionError && <p className="alert" role="alert">{actionError}</p>}
      {funnel.isError && <p className="alert" role="alert">{funnel.error.message}</p>}
      {funnel.data && <Funnel cohorts={funnel.data} />}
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
            <table>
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
                            <Icon name="lock_open" />
                          </button>
                        ) : (
                          <button className="tb dz" type="button" aria-label="Block company" disabled={blocking.isPending} onClick={() => setToBlock(c)}>
                            <Icon name="block" />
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
