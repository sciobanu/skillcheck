import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { acceptDpa, ApiError, eraseCandidateInBlocked, resendVerification, signOut, switchWorkspace } from "../api";
import { EraseDialog } from "../pages/candidates/EraseDialog";
import { useBrand } from "../theme/palette";
import { useMe } from "./useMe";

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

function VerifyBanner({ email }: { email: string }) {
  const resend = useMutation({ mutationFn: resendVerification });
  return (
    <div className="banner" role="status">
      <span className="ms" aria-hidden="true">mail</span>
      <span><b>Verify your email.</b> We sent a link to {email}.</span>
      <button className="btn text" type="button" disabled={resend.isPending} onClick={() => resend.mutate()}>
        Resend link
      </button>
      {resend.isSuccess && <span>A new link is on its way.</span>}
      {resend.error && <span role="alert">{resend.error.message}</span>}
    </div>
  );
}

/** For the owner of a workspace from before sign-up asked for the agreement; nothing is blocked meanwhile. */
function DpaBanner({ workspace }: { workspace: string }) {
  const qc = useQueryClient();
  const accept = useMutation({ mutationFn: acceptDpa, onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }) });
  return (
    <div className="banner" role="status">
      <span className="ms" aria-hidden="true">gavel</span>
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

  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.isError) return <p className="alert" role="alert">{me.error.message}</p>;
  if (!data) return <p role="status" className="page">Loading…</p>;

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
      <p role="status">Switching workspace…</p>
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
          {current?.logoUrl ? (
            <img src={current.logoUrl} alt={current.name} />
          ) : (
            <span className="ms" aria-hidden="true">fact_check</span>
          )}
        </div>
        <NavLink to="/app" end className="rail-i">
          <span className="ind"><span className="ms" aria-hidden="true">folder_open</span></span>
          <span>Projects</span>
        </NavLink>
        <NavLink to="/app/candidates" className="rail-i">
          <span className="ind"><span className="ms" aria-hidden="true">group</span></span>
          <span>Candidates</span>
        </NavLink>
        <NavLink to="/app/members" className="rail-i">
          <span className="ind"><span className="ms" aria-hidden="true">group</span></span>
          <span>Members</span>
        </NavLink>
        <NavLink to="/app/settings" className="rail-i">
          <span className="ind"><span className="ms" aria-hidden="true">settings</span></span>
          <span>Settings</span>
        </NavLink>
        {data.platformAdmin && (
          <NavLink to="/app/platform" className="rail-i">
            <span className="ind"><span className="ms" aria-hidden="true">admin_panel_settings</span></span>
            <span>Platform</span>
          </NavLink>
        )}
      </nav>
      <div className="main">
        <header className="top">
          <div className="tb-title">
            {data.workspaces.length > 1 ? (
              <label className="row">
                <span className="visually-hidden">Workspace</span>
                <select
                  className="sel"
                  value={current?.id ?? ""}
                  disabled={switcher.isPending}
                  onChange={(e) => switcher.mutate(e.target.value)}
                >
                  {!current && <option value="" disabled>Choose a workspace</option>}
                  {data.workspaces.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </label>
            ) : (
              (current?.name ?? "Vettora")
            )}
          </div>
          <div className="me">
            <span className="av s" aria-hidden="true">{initials(data.user.name)}</span>
            <span className="me-n">
              <span>{data.user.name}</span>
              <small>{data.user.email}</small>
            </span>
            <button className="btn text" type="button" disabled={out.isPending} onClick={() => out.mutate()}>Sign out</button>
          </div>
        </header>
        <div className="page">
          {switcher.error && <p className="alert" role="alert">{switcher.error.message}</p>}
          {!data.user.emailVerified && <VerifyBanner email={data.user.email} />}
          {current?.isOwner && !current.dpaAccepted && <DpaBanner workspace={current.name} />}
          {body}
        </div>
      </div>
    </div>
  );
}
