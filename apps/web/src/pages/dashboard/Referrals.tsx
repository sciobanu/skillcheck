import { Badge, Button, Group, Paper, Text, TextInput, ThemeIcon, Title } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type CSSProperties, type FormEvent } from "react";
import { getReferrals, sendReferral, type ReferralStatus } from "../../api";
import { useMe } from "../../shell/useMe";
import { writeClipboardText } from "../../ui/clipboard";
import { Icon } from "../../ui/Icon";
import "./dashboard.css";

const STATUS: Record<ReferralStatus, string> = { invited: "Invited", signed_up: "Signed up", earned: "Earned" };
/** The white buttons of the navy block (Mantine sets the button variables inline, so they are overridden inline). */
const BTN = {
  "--button-bg": "var(--rf-white)",
  "--button-hover": "var(--rf-btn-hover)",
  "--button-color": "var(--rf-btn-ink)",
} as CSSProperties;
const STEP = { "--ti-bg": "var(--rf-chip)", "--ti-color": "var(--rf-white)" } as CSSProperties;
const STATUS_BADGE: Record<ReferralStatus, CSSProperties> = {
  invited: { "--badge-bg": "var(--rf-chip)", "--badge-color": "var(--rf-chip-ink)" } as CSSProperties,
  signed_up: { "--badge-bg": "var(--rf-signed-bg)", "--badge-color": "var(--rf-signed)" } as CSSProperties,
  earned: { "--badge-bg": "var(--rf-ok-bg)", "--badge-color": "var(--rf-ok)" } as CSSProperties,
};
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
    <Paper component="section" className="rf" aria-labelledby="rf-h">
      <div className="rf-main">
        <Badge
          className="rf-tag"
          size="lg"
          tt="uppercase"
          leftSection={<Icon name="gift" size={15} />}
          style={{ "--badge-bg": "var(--rf-chip)", "--badge-color": "var(--rf-tag)" } as CSSProperties}
        >
          Give {r.perReferral}, get {r.perReferral}
        </Badge>
        <Title order={2} id="rf-h" className="rf-title">
          Know a team that hires? Invite them to Vettora.
        </Title>
        <Text component="p">
          When a company you invite has its first candidate assessed, you <b>both get {r.perReferral} credits</b>: {r.perReferral}{" "}
          extra candidates, used automatically once your monthly limit runs out. Credits never expire.
        </Text>
        {r.joinedThrough && !r.joinedThrough.rewarded && (
          <Text component="p" className="rf-note">
            You joined through a referral: you and the company that invited you get {r.perReferral} credits each when your first
            candidate submits.
          </Text>
        )}
        <Group className="rf-link" wrap="nowrap" gap="xs">
          <code>{link.replace(/^https?:\/\//, "")}</code>
          <Button
            type="button"
            className="rf-btn"
            radius={12}
            h={40}
            style={BTN}
            disabled={copy.isPending}
            leftSection={<Icon name="content_copy" size={16} />}
            onClick={() => {
              setStatus("");
              copy.mutate(writeClipboardText(() => Promise.resolve(link)));
            }}
          >
            Copy link
          </Button>
        </Group>
        <form className="rf-mail" onSubmit={submit}>
          <TextInput
            type="email"
            required
            maxLength={254}
            placeholder="colleague@company.com"
            label="Email of someone at another company"
            withAsterisk={false}
            classNames={{ root: "rf-field", label: "visually-hidden", input: "rf-input" }}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={r.emailsLeft === 0}
          />
          <Button
            type="submit"
            className="rf-btn"
            radius={14}
            h={44}
            style={BTN}
            disabled={send.isPending || r.emailsLeft === 0}
            leftSection={<Icon name="mail" size={16} />}
          >
            Send invite
          </Button>
        </form>
        <Text component="p" className="rf-status" role="status">
          {status}
        </Text>
        {(send.error || copy.error) && (
          <Text component="p" className="rf-err" role="alert">
            {(send.error ?? copy.error)!.message}
          </Text>
        )}
        <ol className="rf-steps">
          {["Share your link or send an invite", "They create their organization", `First candidate assessed: +${r.perReferral} each`].map(
            (s, i) => (
              <li key={s}>
                <ThemeIcon className="rf-n" size={24} radius="xl" aria-hidden="true" style={STEP}>
                  {i + 1}
                </ThemeIcon>
                {s}
              </li>
            ),
          )}
        </ol>
      </div>
      <div className="rf-side">
        <div className="rf-stats">
          <Paper className="rf-tile hl" p="md">
            <Text component="b">{r.credits}</Text>
            <small>{r.credits === 1 ? "credit" : "credits"} available</small>
          </Paper>
          <Paper className="rf-tile" p="md">
            <Text component="b">{r.joined}</Text>
            <small>{r.joined === 1 ? "company" : "companies"} joined</small>
          </Paper>
          <Paper className="rf-tile" p="md">
            <Text component="b">{r.invited}</Text>
            <small>invited</small>
          </Paper>
        </div>
        <Text component="p" className="rf-earned">
          {atLimit
            ? `You've earned the maximum of ${r.limit} credits from referrals. Companies you invite still get theirs.`
            : `${r.earned} of ${r.limit} credits earned from referrals.`}
        </Text>
        {r.rows.length === 0 ? (
          <Text component="p" className="rf-empty">
            Companies you invite show up here.
          </Text>
        ) : (
          <ul className="rf-list" aria-label="Companies you invited">
            {r.rows.map((x) => (
              <li key={x.id}>
                <span className={`rf-dot ${x.status}`} aria-hidden="true" />
                <b>{x.name}</b>
                <Badge size="md" style={STATUS_BADGE[x.status]}>
                  {STATUS[x.status]}
                </Badge>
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
    </Paper>
  );
}
