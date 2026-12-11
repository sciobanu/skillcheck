import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getMe, verifySignInCode, type Me } from "../../api";
import { Icon } from "../../ui/Icon";
import { AuthCard, FormError } from "../AuthCard";
import { CodeField, SetupFlow } from "./TwoFactorSetup";

const SignedInAs = ({ email, onSignOut, signingOut }: { email: string; onSignOut: () => void; signingOut: boolean }) => (
  <p className="small muted signed-in-as">
    Signed in as {email} ·{" "}
    <button className="linkish" type="button" disabled={signingOut} onClick={onSignOut}>Sign out</button>
  </p>
);

/** After the right password, with 2FA on: nothing opens until a code from the app, or a backup code. */
export function TwoFactorSignIn({ me, onSignOut, signingOut }: { me: Me; onSignOut: () => void; signingOut: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState("");
  const verify = useMutation({
    mutationFn: () => verifySignInCode(code),
    onSuccess: async () => {
      const next = await qc.fetchQuery({ queryKey: ["me"], queryFn: getMe, staleTime: 0 });
      // Someone in two or more organizations picks one first, as after the password.
      if (next.workspaces.length > 1) navigate(`/choose?next=${encodeURIComponent(location.pathname + location.search)}`);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    verify.mutate();
  };
  const toggle = () => {
    setBackup((b) => !b);
    setCode("");
    verify.reset();
  };
  return (
    <AuthCard
      title={backup ? "Use a backup code" : "Enter your code"}
      badge={<span className="confirm-badge" aria-hidden="true"><Icon name="shield" size={28} /></span>}
    >
      <form onSubmit={submit} className="stack2fa">
        <p className="muted">
          {backup
            ? "Enter one of the backup codes you saved when you turned on 2FA. Each code works once."
            : `Open your authenticator app and enter the 6-digit code for Vettora (${me.user.email}).`}
        </p>
        <CodeField value={code} onChange={setCode} label={backup ? "Backup code" : "Code"} kind={backup ? "backup" : "app"} autoFocus />
        <FormError message={verify.error?.message} />
        <button className="btn filled wide" type="submit" disabled={!code.trim() || verify.isPending}>Continue</button>
        <p className="small">
          <button className="linkish" type="button" onClick={toggle}>{backup ? "Use the authenticator app" : "Use a backup code"}</button>
          {" · "}
          <button className="linkish" type="button" disabled={signingOut} onClick={onSignOut}>Sign in as someone else</button>
        </p>
        {backup && <p className="small muted">Lost your phone and your backup codes? Contact Vettora support from the email of your account.</p>}
      </form>
    </AuthCard>
  );
}

/**
 * When an organization requires 2FA and the user has none, this replaces the whole app (the server refuses everything
 * but the setup and signing out). `lost`: a change they just made was refused, so it wasn't saved.
 */
export function TwoFactorGate({ me, lost, onSignOut, signingOut }: { me: Me; lost: boolean; onSignOut: () => void; signingOut: boolean }) {
  const qc = useQueryClient();
  const orgs = me.twoFactor.requiredBy;
  const who = orgs.length === 0 ? "Your organization" : orgs.length === 1 ? orgs[0] : `${orgs.slice(0, -1).join(", ")} and ${orgs.at(-1)}`;
  return (
    <AuthCard title="Set up 2FA to continue">
      <div className="stack2fa">
        {lost && (
          <p className="note2fa err" role="alert">
            <Icon name="error" size={18} />
            <span>{who} now requires 2FA. <b>Your last change wasn't saved.</b> Set up 2FA, then make it again.</span>
          </p>
        )}
        <p className="note2fa info">
          <Icon name="shield" size={18} />
          <span>
            <b>{who} {orgs.length > 1 ? "require" : "requires"} two-step verification.</b> Set it up to keep using Vettora; it takes about a
            minute and you need your phone.
          </span>
        </p>
        <SetupFlow done="Continue to Vettora" onDone={() => void qc.invalidateQueries({ queryKey: ["me"] })} />
        <SignedInAs email={me.user.email} onSignOut={onSignOut} signingOut={signingOut} />
      </div>
    </AuthCard>
  );
}

const DISMISSED = "vettora.2fa-banner-dismissed";

/** For everyone without 2FA in organizations that don't require it. "Not now" hides it until the next sign-in. */
export function TwoFactorBanner({ onSetUp }: { onSetUp: () => void }) {
  const [hidden, setHidden] = useState(() => sessionStorage.getItem(DISMISSED) === "1");
  if (hidden) return null;
  return (
    <div className="banner2fa" role="status">
      <span className="banner2fa-ic" aria-hidden="true"><Icon name="shield" size={20} /></span>
      <span className="banner2fa-t">
        <b>Please activate 2FA from your profile menu.</b>
        <span>A code from your phone at sign-in keeps your candidates' data safe if your password leaks.</span>
      </span>
      <button className="btn filled" type="button" onClick={onSetUp}>Activate 2FA</button>
      <button
        className="btn text"
        type="button"
        onClick={() => {
          sessionStorage.setItem(DISMISSED, "1");
          setHidden(true);
        }}
      >
        Not now
      </button>
    </div>
  );
}
