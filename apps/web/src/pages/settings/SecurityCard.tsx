import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { getTwoFactorPolicy, setTwoFactorRequired, type TwoFactorPolicy } from "../../api";
import { useMe } from "../../shell/useMe";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";
import { CodeField, TwoFactorDialog } from "../twofactor/TwoFactorSetup";

const names = (list: string[]) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/** Owners and admins require two-step verification (2FA) for everyone in the organization, or stop requiring it. */
export function SecurityCard({ workspace }: { workspace: string }) {
  const me = useMe().data;
  const policy = useQuery({ queryKey: ["two-factor-policy"], queryFn: getTwoFactorPolicy });
  const [dialog, setDialog] = useState<"change" | "own" | "setup" | null>(null);
  if (!policy.data || !me) return null;
  const p = policy.data;
  const without = p.people.filter((x) => !x.on);
  const onCount = p.people.length - without.length;
  const since = p.since ? new Date(p.since).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";

  return (
    <details className="card settings-card fold" style={{ marginTop: 16 }}>
      <summary>
        <Icon name="chevron_down" className="fold-chev" />
        <span className="fold-t">
          <h2>Security</h2>
          <span className="muted small">
            Two-step verification {p.required ? "required" : "not required"} · {onCount} of {p.people.length}{" "}
            {p.people.length === 1 ? "person has" : "people have"} it on
          </span>
        </span>
        <Icon name="shield" className="fold-ic" />
      </summary>
      <div className="row spread" style={{ alignItems: "flex-start", marginTop: 12 }}>
        <div>
          <p style={{ margin: 0, fontWeight: 500 }}>Require two-step verification (2FA)</p>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            Everyone in {workspace}, owners and admins included, must use a code from an authenticator app to work here.
          </p>
        </div>
        <label className="sw">
          <input
            type="checkbox"
            checked={p.required}
            aria-label="Require two-step verification"
            onChange={() => setDialog(me.twoFactor.on ? "change" : "own")}
          />
        </label>
      </div>
      {p.required && (
        <p className="note2fa ok" style={{ marginTop: 12 }}>
          <Icon name="verified" size={18} />
          <span><b>Required since {since}</b>{p.byName ? `, turned on by ${p.byName}` : ""}.</span>
        </p>
      )}
      <div className="row spread" style={{ marginTop: 12 }}>
        <b className="small">{onCount} of {p.people.length} people have 2FA on</b>
        <Link className="small" to="/app/members">See all members</Link>
      </div>
      <div className="meter2fa" aria-hidden="true"><span style={{ width: `${(100 * onCount) / Math.max(p.people.length, 1)}%` }} /></div>
      {without.length > 0 && (
        <ul className="people2fa">
          {without.map((x) => (
            <li key={x.userId}>
              <span>{x.name} <span className="muted small">· {x.role[0]!.toUpperCase() + x.role.slice(1)}</span></span>
              <span>
                {p.required && <span className="muted small">Blocked until they set it up </span>}
                <span className="chip warn s">Off</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {dialog === "change" && <ChangeDialog policy={p} workspace={workspace} onClose={() => setDialog(null)} />}
      {dialog === "own" && (
        <Dialog open title="Turn on your own 2FA first" onClose={() => setDialog(null)}>
          <p className="muted">To require 2FA for everyone, you need it yourself, so you can't lock yourself out. It takes about a minute.</p>
          <div className="dlg-act">
            <button type="button" className="btn text" onClick={() => setDialog(null)}>Cancel</button>
            <button type="button" className="btn filled" onClick={() => setDialog("setup")}>Set up 2FA</button>
          </div>
        </Dialog>
      )}
      {dialog === "setup" && <TwoFactorDialog twoFactor={me.twoFactor} onClose={() => setDialog(null)} />}
    </details>
  );
}

function ChangeDialog({ policy, workspace, onClose }: { policy: TwoFactorPolicy; workspace: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const turnOn = !policy.required;
  const change = useMutation({
    mutationFn: () => setTwoFactorRequired(turnOn, code),
    onSuccess: (next) => {
      qc.setQueryData(["two-factor-policy"], next);
      void qc.invalidateQueries({ queryKey: ["members"] });
      void qc.invalidateQueries({ queryKey: ["me"] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };
  const without = policy.people.filter((x) => !x.on).map((x) => x.name);
  return (
    <Dialog open title={turnOn ? `Require 2FA in ${workspace}?` : "Stop requiring 2FA?"} onClose={onClose}>
      <form onSubmit={submit} className="stack2fa">
        {turnOn ? (
          <>
            {without.length > 0 ? (
              <p>
                <b>{names(without)}</b> {without.length === 1 ? "doesn't" : "don't"} have 2FA yet. From now on they can't use Vettora until they
                set it up: any page they open shows the setup. Nothing they did is lost.
              </p>
            ) : (
              <p>Everyone in {workspace} already has 2FA on. New members will set it up right after joining.</p>
            )}
            <p className="muted small">Owners and admins get an email about this change.</p>
          </>
        ) : (
          <p>People who already use 2FA keep it. Others can work in {workspace} with their password only, and see the reminder again.</p>
        )}
        <CodeField value={code} onChange={setCode} label="Your code, to confirm" kind="either" autoFocus />
        <p className="muted small">A code from your authenticator app, or one of your backup codes.</p>
        <FormError message={change.error?.message} />
        <div className="dlg-act">
          <button type="button" className="btn text" onClick={onClose}>Cancel</button>
          <button type="submit" className={turnOn ? "btn filled" : "btn filled danger"} disabled={!code.trim() || change.isPending}>
            {turnOn ? "Require 2FA" : "Stop requiring"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
