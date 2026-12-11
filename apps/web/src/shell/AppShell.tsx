import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { acceptDpa, ApiError, eraseCandidateInBlocked, resendVerification, signOut, switchWorkspace } from "../api";
import { AuthCard } from "../pages/AuthCard";
import { EraseDialog } from "../pages/candidates/EraseDialog";
import { useBrand } from "../theme/palette";
import { useMe } from "./useMe";
import { Icon } from "../ui/Icon";
import { MenuButton, type MenuItem } from "../ui/MenuButton";

/** Until the email address is confirmed, this replaces the whole app (the server refuses everything else too). */
function ConfirmEmail({ email, onSignOut, signingOut }: { email: string; onSignOut: () => void; signingOut: boolean }) {
  const qc = useQueryClient();
  const resend = useMutation({ mutationFn: resendVerification });
  return (
    <AuthCard title="Confirm your email">
      <p>
        We sent a link to <b>{email}</b>. Open it in this browser to start using Vettora.
      </p>
      <p className="muted small">Nothing arrived? Check your spam folder, or ask for a new link.</p>
      <div className="row" style={{ flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        <button className="btn filled" type="button" disabled={resend.isPending} onClick={() => resend.mutate()}>
          Send a new link
        </button>
        <button className="btn text" type="button" onClick={() => void qc.invalidateQueries({ queryKey: ["me"] })}>
          I've confirmed it
        </button>
        <button className="btn text" type="button" disabled={signingOut} onClick={onSignOut}>
          Sign out
        </button>
      </div>
      {resend.isSuccess && <p role="status">A new link is on its way.</p>}
      {resend.error && <p className="alert" role="alert">{resend.error.message}</p>}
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
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const me = useMe();
  const data = me.data;
  const current = data?.workspaces.find((w) => w.id === data.currentWorkspaceId);
  const first = data?.workspaces[0];

  useBrand(current?.brandColor);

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
        { label: "Sign out", icon: "log_out", disabled: out.isPending, onSelect: () => out.mutate() },
      ]
    : [];

  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.isError) return <p className="alert" role="alert">{me.error.message}</p>;
  if (!data) return <p role="status" className="page">Loading…</p>;
  if (!data.user.emailVerified) return <ConfirmEmail email={data.user.email} onSignOut={() => out.mutate()} signingOut={out.isPending} />;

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
          <MenuButton label={data.user.name} variant="profile" align="end" ariaLabel={`Account: ${data.user.name}`} items={profileItems} />
        </header>
        <div className="page">
          {switcher.error && <p className="alert" role="alert">{switcher.error.message}</p>}
          {current?.role === "owner" && !current.dpaAccepted && <DpaBanner workspace={current.name} />}
          {body}
        </div>
      </div>
    </div>
  );
}
