import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useMe } from "../../shell/useMe";
import { getPlatformCompanies, resetCompanyUsage, type PlatformCompany } from "../../api";

/** `2026-12` → `December 2026`. */
const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
};
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

/** The Vettora operator's dashboard: every company and its usage this month, with a reset. */
export function PlatformPage() {
  const qc = useQueryClient();
  const me = useMe();
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState<string>();

  const companies = useQuery({ queryKey: ["platform-companies"], queryFn: getPlatformCompanies });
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
                  <th>Owner</th>
                  <th>Created</th>
                  <th>Candidates</th>
                  <th>Emails</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.ownerEmail ?? "—"}</td>
                    <td>{day(c.createdAt)}</td>
                    <td>{c.started} / {c.cap}</td>
                    <td>{c.invitesSent} / {c.inviteLimit}</td>
                    <td>
                      <button
                        className="btn text danger"
                        type="button"
                        disabled={reset.isPending}
                        onClick={() =>
                          window.confirm(
                            `Reset ${c.name}'s counts for ${monthLabel(c.month)}? Candidates started and invitation emails go back to 0.`,
                          ) && reset.mutate(c)
                        }
                      >
                        Reset
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )
      )}
    </>
  );
}
