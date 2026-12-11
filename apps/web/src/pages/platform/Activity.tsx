import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getPlatformActivity, PLATFORM_EVENT_TYPES, type Decision, type PlatformEvent, type PlatformEventType } from "../../api";
import { Icon } from "../../ui/Icon";
import { DECISION_LABEL } from "../evaluations/labels";
import { pageWindow } from "../projects/AllProjects";
import { Section } from "./Section";

const TYPE_LABEL: Record<PlatformEventType, string> = {
  account: "Account",
  member: "Members",
  project: "Project",
  candidate: "Candidates",
  evaluation: "Evaluation",
  referral: "Referrals",
  platform: "Platform",
};
const TYPE_CHIP: Record<PlatformEventType, string> = {
  account: "",
  member: "warn",
  project: "pri",
  candidate: "ter",
  evaluation: "ok",
  referral: "pri",
  platform: "fail",
};
const STATUS_VERB: Record<string, string> = {
  activate: "Activated",
  suspend: "Suspended",
  resume: "Resumed",
  archive: "Archived",
  reactivate: "Reactivated",
  delete: "Deleted",
  restore: "Restored",
};

/** What the person did, as a sentence. Project names are shown; candidates never are. */
export function describe(e: PlatformEvent): React.ReactNode {
  const project = e.projectName ? <b>{e.projectName}</b> : "a project";
  // "Created project Night Nurse", or "Created a project" when the name is unknown.
  const named = e.projectName ? <>project <b>{e.projectName}</b></> : "a project";
  switch (e.kind) {
    case "account.signed_up":
      return e.detail === "invited" ? "Signed up through an invitation and created the company" : "Signed up and created the company";
    case "account.verified":
      return "Verified their email";
    case "account.signed_in":
      return "Signed in";
    case "account.password_reset":
      return "Reset their password";
    case "account.2fa_on":
      return "Turned on two-step verification";
    case "account.2fa_off":
      return "Turned off two-step verification";
    case "member.invited":
      return `Invited a new ${e.detail === "admin" ? "Admin" : "Member"}`;
    case "member.joined":
      return "Joined the company";
    case "member.removed":
      return "Removed a member";
    case "member.left":
      return "Left the company";
    case "member.2fa_required":
      return e.detail === "off" ? "Stopped requiring two-step verification" : "Required two-step verification";
    case "project.created":
      return <>Created {named}</>;
    case "project.assessment_uploaded":
      return <>Uploaded an assessment to {project}</>;
    case "project.status":
      return <>{STATUS_VERB[e.detail ?? ""] ?? "Changed"} {named}</>;
    case "candidate.added":
      return "Added a candidate";
    case "candidate.invited":
      return <>Invited a candidate to {project}</>;
    case "evaluation.decided":
      return <>Marked a candidate in {project} as {DECISION_LABEL[e.detail as Decision] ?? e.detail}</>;
    case "platform.blocked":
      return "Blocked the company";
    case "platform.unblocked":
      return "Unblocked the company";
    case "platform.usage_reset":
      return "Reset the company's usage";
    case "platform.user_blocked":
      return "Blocked a user";
    case "platform.user_unblocked":
      return "Unblocked a user";
    case "platform.user_deleted":
      return "Deleted a user";
    case "platform.user_2fa_reset":
      return "Reset a user's two-step verification";
    case "platform.company_invited":
      return <>Invited <b>{e.detail ?? "a company"}</b> to create an organization</>;
    case "referral.invited":
      return "Invited another company to Vettora";
    case "referral.joined":
      return <><b>{e.detail ?? "A company"}</b> joined through their referral</>;
    default:
      return e.kind;
  }
}

export const when = (t: number) =>
  new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

/** Everything people did across all companies, newest first, with a type filter, a search and pages. */
export function Activity() {
  const [type, setType] = useState<PlatformEventType | null>(null);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  // The search runs once typing pauses.
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  const activity = useQuery({
    queryKey: ["platform-activity", page, type, q],
    queryFn: () => getPlatformActivity(page, type, q),
    placeholderData: keepPreviousData,
  });
  const data = activity.data;
  // The header's summary: the whole log, whatever the filter (the same request as the unfiltered first page).
  const overview = useQuery({ queryKey: ["platform-activity", 1, null, ""], queryFn: () => getPlatformActivity(1, null, "") });
  const latest = overview.data?.rows[0];
  const summary = overview.data && (
    <>
      {overview.data.total} {overview.data.total === 1 ? "event" : "events"}
      {latest && <> · latest {when(latest.at)}</>}
    </>
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const from = data ? (data.page - 1) * data.pageSize : 0;

  const chip = (value: PlatformEventType | null, label: string) => (
    <button
      key={label}
      type="button"
      className="fc"
      aria-pressed={type === value}
      onClick={() => {
        setType(value);
        setPage(1);
      }}
    >
      {label}
    </button>
  );

  return (
    <Section title="Activity" summary={summary}>
      <div className="act-bar">
        <label className="tf act-search">
          <input
            type="search"
            aria-label="Search activity"
            placeholder="Search by person, email or company"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <span className="fcs" role="group" aria-label="Activity type">
          {chip(null, "All")}
          {PLATFORM_EVENT_TYPES.map((t) => chip(t, TYPE_LABEL[t]))}
        </span>
      </div>
      {activity.isError && <p className="alert" role="alert">{activity.error.message}</p>}
      {activity.isPending ? (
        <p role="status">Loading…</p>
      ) : (
        data && (
          <>
            <table className="ctable act-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Person</th>
                  <th>Company</th>
                  <th>Type</th>
                  <th>Activity</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((e) => {
                  const t = e.kind.split(".")[0] as PlatformEventType;
                  return (
                    <tr key={e.id}>
                      <td className="muted act-when">{when(e.at)}</td>
                      <td>
                        {e.userEmail ? (
                          <span className="who">
                            <span className="av act-av" aria-hidden="true">{initials(e.userName ?? e.userEmail)}</span>
                            <span>
                              <b>{e.userName}</b>
                              <span className="muted">{e.userEmail}</span>
                            </span>
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>{e.companyName ?? <span className="muted">—</span>}</td>
                      <td>
                        <span className={`chip s ${TYPE_CHIP[t] ?? ""}`}>{TYPE_LABEL[t] ?? t}</span>
                      </td>
                      <td>{describe(e)}</td>
                    </tr>
                  );
                })}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">No activity matches.</td>
                  </tr>
                )}
              </tbody>
            </table>
            <nav aria-label="Pages of activity" className="pager">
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
    </Section>
  );
}
