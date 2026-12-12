import { Title } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { getReferrals, sendReferral, type ReferralStatus } from "../../api";
import { useMe } from "../../shell/useMe";
import { writeClipboardText } from "../../ui/clipboard";
import { Icon } from "../../ui/Icon";
import "./dashboard.css";

const STATUS: Record<ReferralStatus, string> = { invited: "Invited", signed_up: "Signed up", earned: "Earned" };
const date = (t: number) => new Date(t).toLocaleDateString("en", { month: "short", day: "numeric" });

/** "Give 10, get 10": the company's referral link, invitations by email and the credits they earned. */
export function Referrals() {
  const qc = useQueryClient();
  const workspaceId = useMe().data?.currentWorkspaceId;
  const q = useQuery({ queryKey: ["referrals", workspaceId], queryFn: getReferrals, enabled: !!workspaceId });
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("");
  const copy = useMutation({
    mutationFn: (p: Promise<void>) => p,
    onSuccess: () => setStatus("Link copied."),
  });
  const send = useMutation({
    mutationFn: sendReferral,
    onSuccess: (_r, to) => {
      setEmail("");
      setStatus(`Invitation sent to ${to}.`);
      void qc.invalidateQueries({ queryKey: ["referrals", workspaceId] });
    },
  });

  if (!q.data) return null;
  const r = q.data;
  const link = `${window.location.origin}/signup?ref=${r.code}`;
  const atLimit = r.earned >= r.limit;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setStatus("");
    send.mutate(email.trim());
  };

  return (
    <section className="rf" aria-labelledby="rf-h">
      <div className="rf-main">
        <span className="rf-tag">
          <Icon name="gift" />
          Give {r.perReferral}, get {r.perReferral}
        </span>
        <Title order={2} id="rf-h" className="rf-title">
          Know a team that hires? Invite them to Vettora.
        </Title>
        <p>
          When a company you invite has its first candidate assessed, you <b>both get {r.perReferral} credits</b>: {r.perReferral}{" "}
          extra candidates, used automatically once your monthly limit runs out. Credits never expire.
        </p>
        {r.joinedThrough && !r.joinedThrough.rewarded && (
          <p className="rf-note">
            You joined through a referral: you and the company that invited you get {r.perReferral} credits each when your first
            candidate submits.
          </p>
        )}
        <div className="rf-link">
          <code>{link.replace(/^https?:\/\//, "")}</code>
          <button
            type="button"
            className="rf-btn"
            disabled={copy.isPending}
            onClick={() => {
              setStatus("");
              copy.mutate(writeClipboardText(() => Promise.resolve(link)));
            }}
          >
            <Icon name="content_copy" />
            Copy link
          </button>
        </div>
        <form className="rf-mail" onSubmit={submit}>
          <label className="visually-hidden" htmlFor="rf-email">
            Email of someone at another company
          </label>
          <input
            id="rf-email"
            className="rf-input"
            type="email"
            required
            maxLength={254}
            placeholder="colleague@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={r.emailsLeft === 0}
          />
          <button type="submit" className="rf-btn" disabled={send.isPending || r.emailsLeft === 0}>
            <Icon name="mail" />
            Send invite
          </button>
        </form>
        <p className="rf-status" role="status">
          {status}
        </p>
        {(send.error || copy.error) && (
          <p className="rf-err" role="alert">
            {(send.error ?? copy.error)!.message}
          </p>
        )}
        <ol className="rf-steps">
          <li>Share your link or send an invite</li>
          <li>They create their organization</li>
          <li>First candidate assessed: +{r.perReferral} each</li>
        </ol>
      </div>
      <div className="rf-side">
        <div className="rf-stats">
          <div className="hl">
            <b>{r.credits}</b>
            <small>{r.credits === 1 ? "credit" : "credits"} available</small>
          </div>
          <div>
            <b>{r.joined}</b>
            <small>{r.joined === 1 ? "company" : "companies"} joined</small>
          </div>
          <div>
            <b>{r.invited}</b>
            <small>invited</small>
          </div>
        </div>
        <p className="rf-earned">
          {atLimit
            ? `You've earned the maximum of ${r.limit} credits from referrals. Companies you invite still get theirs.`
            : `${r.earned} of ${r.limit} credits earned from referrals.`}
        </p>
        {r.rows.length === 0 ? (
          <p className="rf-empty">Companies you invite show up here.</p>
        ) : (
          <ul className="rf-list" aria-label="Companies you invited">
            {r.rows.map((x) => (
              <li key={x.id}>
                <span className={`rf-dot ${x.status}`} aria-hidden="true" />
                <b>{x.name}</b>
                <span className={`rf-s ${x.status}`}>{STATUS[x.status]}</span>
                <span className="rf-w">
                  {x.status === "earned"
                    ? x.credits > 0
                      ? `+${x.credits} credits`
                      : "No credits (limit reached)"
                    : x.status === "signed_up"
                      ? "First assessment pending"
                      : date(x.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
