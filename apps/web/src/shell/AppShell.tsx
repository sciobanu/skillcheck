import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { acceptDpa, ApiError, eraseCandidateInBlocked, resendVerification, signOut, switchWorkspace, TWO_FACTOR_EVENT, type TwoFactorEventDetail } from "../api";
import { AuthCard } from "../pages/AuthCard";
import { EraseDialog } from "../pages/candidates/EraseDialog";
import { TwoFactorBanner, TwoFactorGate, TwoFactorSignIn } from "../pages/twofactor/TwoFactorScreens";
import { TwoFactorDialog } from "../pages/twofactor/TwoFactorSetup";
import { BrandScope } from "../theme/BrandScope";
import { useMe } from "./useMe";
import { Icon } from "../ui/Icon";
import { MenuButton, type MenuItem } from "../ui/MenuButton";

/** Until the email address is confirmed, this replaces the whole app (the server refuses everything else too). */
const RESEND_WAIT_S = 60;

/** The only screen an account sees until its email address is confirmed (the server refuses everything else). */
function ConfirmEmail({ email, onSignOut, signingOut }: { email: string; onSignOut: () => void; signingOut: boolean }) {
  const qc = useQueryClient();
  const [note, setNote] = useState<{ tone: "ok" | "info" | "warn"; text: string } | null>(null);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const resend = useMutation({
    mutationFn: resendVerification,
    onSuccess: () => {
      setNote({ tone: "ok", text: "A new link is on its way. It can take a minute to arrive." });
      setWait(RESEND_WAIT_S);
    },
    onError: (e) =>
      setNote({ tone: e instanceof ApiError && e.status === 429 ? "info" : "warn", text: e.message }),
  });
  const check = useMutation({
    mutationFn: async () => {
      await qc.refetchQueries({ queryKey: ["me"] });
      return qc.getQueryData<{ user: { emailVerified: boolean } }>(["me"])?.user.emailVerified ?? false;
    },
    onSuccess: (confirmed) => {
      if (!confirmed)
        setNote({ tone: "warn", text: "We don't see the confirmation yet. Go to your inbox, click the link in the newest email from Vettora, then try again." });
    },
  });
  const clock = `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`;
  return (
    <AuthCard
      title="Check your inbox"
      badge={
        <span className="confirm-badge" aria-hidden="true">
          <Icon name="mail" size={28} />
        </span>
      }
    >
      <div className="confirm">
        <div className="confirm-text">
          <p>We sent a confirmation link to</p>
          <p className="confirm-email">{email}</p>
          <p>Go to your inbox and click the confirmation link to start using Vettora. The link works for 48 hours.</p>
        </div>
        {note && (
          <p className={`confirm-note ${note.tone}`} role={note.tone === "warn" ? "alert" : "status"}>
            <Icon name={note.tone === "ok" ? "check" : note.tone === "info" ? "info" : "error"} size={18} />
            <span>{note.text}</span>
          </p>
        )}
        <div className="confirm-actions">
          <button className="btn filled wide" type="button" disabled={check.isPending} onClick={() => check.mutate()}>
            I've confirmed my email
          </button>
          <button className="btn outlined wide" type="button" disabled={resend.isPending || wait > 0} onClick={() => resend.mutate()}>
            {wait > 0 ? `Send a new link (${clock})` : "Send a new link"}
          </button>
        </div>
        <div className="confirm-help">
          <p>Nothing arrived? Look in your spam or promotions folder. The email comes from Vettora.</p>
          <p>
            Wrong address?{" "}
            <button className="linkish" type="button" disabled={signingOut} onClick={onSignOut}>
              Sign out
            </button>{" "}
            and sign up again with the right one.
          </p>
        </div>
      </div>
    </AuthCard>
  );
}

/** For the owner of a workspace from before sign-up asked for the agreement; nothing is blocked meanwhile. */
function DpaBanner({ workspace }: { workspace: string }) {
  const qc = useQueryClient();
  const accept = useMutation({ mutationFn: acceptDpa, onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }) });
  return (
    <div className="banner" role="status">
      <Icon name="gavel" />
      <span>{workspace} hasn't accepted the data-processing agreement yet.</span>
      <a className="btn text" href="/legal/dpa" target="_blank" rel="noopener">
        Read the agreement
      </a>
      <button className="btn text" type="button" disabled={accept.isPending} onClick={() => accept.mutate()}>
        Accept the agreement
      </button>
      {accept.error && <span role="alert">{accept.error.message}</span>}
    </div>
  );
}

/** The owner of a blocked company can still delete everything about a candidate's email address. */
function BlockedErase({ workspace }: { workspace: { id: string; name: string } }) {
  const headingId = useId();
  const [erasing, setErasing] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>Delete candidate data for {workspace.name}</h2>
      <p>Your organization's access is blocked, but you can still delete everything about a candidate's email address.</p>
      <button className="btn text danger" type="button" onClick={() => setErasing(true)}>Delete by email</button>
      <p role="status" className="notice">{message}</p>
      {erasing && (
        <EraseDialog
          erase={(email) => eraseCandidateInBlocked(workspace.id, email)}
          onClose={() => setErasing(false)}
          onErased={(email) => {
            setErasing(false);
            setMessage(`Everything about ${email} is deleted.`);
          }}
        />
      )}
    </section>
  );
}

export function AppShell() {
  const data = useMe().data;
  const current = data?.workspaces.find((w) => w.id === data.currentWorkspaceId);
  return (
    <BrandScope brand={current?.brandColor}>
      <AppShellBody />
    </BrandScope>
  );
}

function AppShellBody() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const me = useMe();
  const data = me.data;
  const current = data?.workspaces.find((w) => w.id === data.currentWorkspaceId);
  const first = data?.workspaces[0];

  const [twoFactorOpen, setTwoFactorOpen] = useState(false);
  // A request refused for 2FA (the code step, or a requirement that started while this tab was open): show that screen.
  const [lostChange, setLostChange] = useState(false);
  useEffect(() => {
    const onRefused = (e: Event) => {
      if ((e as CustomEvent<TwoFactorEventDetail>).detail.lost) setLostChange(true);
      void qc.invalidateQueries({ queryKey: ["me"] });
    };
    window.addEventListener(TWO_FACTOR_EVENT, onRefused);
    return () => window.removeEventListener(TWO_FACTOR_EVENT, onRefused);
  }, [qc]);

  const switcher = useMutation({
    mutationFn: switchWorkspace,
    onSuccess: () => qc.invalidateQueries(),
  });
  const out = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      qc.clear();
      navigate("/signin");
    },
  });

  // The current workspace is gone (the user was removed from it): fall back to the first one, once per id.
  const fallbackTried = useRef<string | null>(null);
  const switchTo = switcher.mutate;
  useEffect(() => {
    if (data && !current && first && fallbackTried.current !== first.id) {
      fallbackTried.current = first.id;
      switchTo(first.id);
    }
  }, [data, current, first, switchTo]);

  const profileItems: MenuItem[] = data
    ? [
        { heading: data.user.name, sub: data.user.email },
        ...(data.workspaces.length > 1
          ? [
              { heading: "Switch organization" },
              ...data.workspaces.map((w) => ({
                label: w.name,
                checked: w.id === current?.id,
                disabled: switcher.isPending,
                onSelect: () => {
                  if (w.id !== current?.id) switcher.mutate(w.id);
                },
              })),
              { separator: true as const },
            ]
          : []),
        {
          label: "Two-step verification (2FA)",
          icon: data.twoFactor.on ? "shield_check" : "shield",
          chip: data.twoFactor.on ? { label: "On", tone: "ok" as const } : { label: "Off", tone: "warn" as const },
          onSelect: () => setTwoFactorOpen(true),
        },
        { separator: true as const },
        { label: "Sign out", icon: "log_out", disabled: out.isPending, onSelect: () => out.mutate() },
      ]
    : [];

  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.isError) return <p className="alert" role="alert">{me.error.message}</p>;
  if (!data) return <p role="status" className="page">Loading…</p>;
  if (!data.user.emailVerified) return <ConfirmEmail email={data.user.email} onSignOut={() => out.mutate()} signingOut={out.isPending} />;
  if (data.twoFactor.state === "code") return <TwoFactorSignIn me={data} onSignOut={() => out.mutate()} signingOut={out.isPending} />;
  if (data.twoFactor.state === "setup") {
    return <TwoFactorGate me={data} lost={lostChange} onSignOut={() => out.mutate()} signingOut={out.isPending} />;
  }

  // Shown to an owner of a blocked company wherever they are: also above an active company's pages.
  const blockedErase = data.blockedOwned.map((w) => <BlockedErase key={w.id} workspace={w} />);
  const body = current ? (
    <>
      {blockedErase}
      <Outlet />
    </>
  ) : first ? (
    <>
      {blockedErase}
      <p role="status">Switching organization…</p>
    </>
  ) : (
    <>
      <p>You don't have access to any organization. If your organization's access was blocked, contact Vettora support.</p>
      {blockedErase}
    </>
  );

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="rail-logo">
          <NavLink to="/app" end aria-label="Home">
            <img src="/brand/vettora-icon.svg" alt="" />
          </NavLink>
        </div>
        <NavLink to="/app/projects" className="rail-i">
          <span className="ind"><Icon name="folder" /></span>
          <span>Projects</span>
        </NavLink>
        <NavLink to="/app/candidates" className="rail-i">
          <span className="ind"><Icon name="users" /></span>
          <span>Candidates</span>
        </NavLink>
        <NavLink to="/app/members" className="rail-i">
          <span className="ind"><Icon name="user_cog" /></span>
          <span>Members</span>
        </NavLink>
        <NavLink to="/app/settings" className="rail-i">
          <span className="ind"><Icon name="settings" /></span>
          <span>Settings</span>
        </NavLink>
        {data.platformAdmin && (
          <NavLink to="/app/platform" className="rail-i">
            <span className="ind"><Icon name="shield" /></span>
            <span>Platform</span>
          </NavLink>
        )}
      </nav>
      <div className="main">
        <header className="top">
          <div className="tb-title">
            {current?.logoUrl ? <img className="tb-logo" src={current.logoUrl} alt={current.name} title={current.name} /> : (current?.name ?? "Vettora")}
          </div>
          <MenuButton label={data.user.name} variant="profile" align="end" ariaLabel={`Account: ${data.user.name}`} items={profileItems} dot={data.twoFactor.on ? undefined : "2FA is off"} />
        </header>
        <div className="page">
          {switcher.error && <p className="alert" role="alert">{switcher.error.message}</p>}
          {current?.role === "owner" && !current.dpaAccepted && <DpaBanner workspace={current.name} />}
          {!data.twoFactor.on && <TwoFactorBanner onSetUp={() => setTwoFactorOpen(true)} />}
          {body}
        </div>
      </div>
      {twoFactorOpen && <TwoFactorDialog twoFactor={data.twoFactor} onClose={() => setTwoFactorOpen(false)} />}
    </div>
  );
}
