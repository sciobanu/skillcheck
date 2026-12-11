import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { encode } from "uqr";
import { disableTwoFactor, enableTwoFactor, newBackupCodes, setupTwoFactor, type TwoFactor } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";

/** The otpauth link as a QR code for the authenticator app. */
export function QrCode({ text, size = 168 }: { text: string; size?: number }) {
  const qr = encode(text, { border: 2 });
  const path = qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
      <rect width={qr.size} height={qr.size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/**
 * A code field. "app": the 6-digit code; "backup": a backup code; "either": an app code or a backup code (shown as an
 * app code, which most people type).
 */
export function CodeField({ value, onChange, label = "Code", kind = "app", autoFocus = false }: { value: string; onChange: (v: string) => void; label?: string; kind?: "app" | "backup" | "either"; autoFocus?: boolean }) {
  return (
    <label className="tf">
      <span>{label}</span>
      <input
        className={kind === "backup" ? "code-in backup" : "code-in"}
        inputMode={kind === "app" ? "numeric" : "text"}
        autoComplete="one-time-code"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={kind === "app" ? 7 : 12}
        placeholder={kind === "backup" ? "xxxx-xxxx" : "000 000"}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const names = ["Scan", "Confirm", "Backup codes"];
  return (
    <ol className="steps2fa" aria-label="Steps">
      {names.map((n, i) => (
        <li key={n} className={i + 1 < at ? "done" : i + 1 === at ? "now" : ""} aria-current={i + 1 === at ? "step" : undefined}>
          <span className="n">{i + 1 < at ? <Icon name="check" size={14} /> : i + 1}</span>
          {n}
        </li>
      ))}
    </ol>
  );
}

const download = (codes: string[]) => {
  const text = `Vettora backup codes\nEach code works once, instead of a code from your authenticator app.\n\n${codes.join("\n")}\n`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = "vettora-backup-codes.txt";
  a.click();
  URL.revokeObjectURL(a.href);
};

/** The backup codes, shown once, with copy and download; `onDone` after "I saved my backup codes". */
export function BackupCodes({ codes, done, onDone }: { codes: string[]; done: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack2fa">
      <p className="muted small">Each code works once, if you lose your phone. They're shown only now.</p>
      <ul className="backup-codes" aria-label="Backup codes">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="row">
        <button
          type="button"
          className="btn outlined"
          onClick={() => void navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true))}
        >
          <Icon name={copied ? "check" : "content_copy"} />
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="btn outlined" onClick={() => download(codes)}>
          <Icon name="download" />
          Download .txt
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        I saved my backup codes
      </label>
      <button type="button" className="btn filled wide" disabled={!saved} onClick={onDone}>{done}</button>
    </div>
  );
}

/** Scan → confirm with a code → backup codes. `onDone` once the codes are saved (2FA is on from the confirm step). */
export function SetupFlow({ done = "Done", onDone }: { done?: string; onDone: () => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const setup = useMutation({ mutationFn: setupTwoFactor });
  const enable = useMutation({ mutationFn: () => enableTwoFactor(code), onSuccess: () => setStep(3) });
  const start = setup.mutate;
  useEffect(() => start(), [start]);

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    enable.mutate();
  };

  if (step === 3 && enable.data) {
    return (
      <>
        <Steps at={3} />
        <BackupCodes codes={enable.data.backupCodes} done={done} onDone={onDone} />
      </>
    );
  }
  if (step === 2) {
    return (
      <form className="stack2fa" onSubmit={confirm}>
        <Steps at={2} />
        <p className="muted small">Enter the 6-digit code the app shows for Vettora.</p>
        <CodeField value={code} onChange={setCode} autoFocus />
        <FormError message={enable.error?.message} />
        <div className="row spread">
          <button type="button" className="btn text" onClick={() => setStep(1)}>Back</button>
          <button type="submit" className="btn filled" disabled={!code.trim() || enable.isPending}>Turn on 2FA</button>
        </div>
      </form>
    );
  }
  const key = setup.data?.secret.match(/.{1,4}/g)!.join(" ");
  return (
    <div className="stack2fa">
      <Steps at={1} />
      <p className="muted small">Scan this code with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
      {setup.data ? (
        <div className="qr-row">
          <QrCode text={setup.data.uri} />
          <div className="small">
            <p className="muted">Can't scan it? Enter this key:</p>
            <p className="key2fa">{key}</p>
            <button type="button" className="btn text" onClick={() => void navigator.clipboard.writeText(setup.data!.secret).then(() => setCopied(true))}>
              <Icon name={copied ? "check" : "content_copy"} />
              {copied ? "Copied" : "Copy key"}
            </button>
          </div>
        </div>
      ) : (
        !setup.error && <p role="status">Preparing…</p>
      )}
      <FormError message={setup.error?.message} />
      <button type="button" className="btn filled wide" disabled={!setup.data} onClick={() => setStep(2)}>Next</button>
    </div>
  );
}

type Manage = "view" | "codes" | "off";

/** From the profile menu (and Settings): set up 2FA, or see it, get new backup codes and turn it off. */
export function TwoFactorDialog({ twoFactor, onClose }: { twoFactor: TwoFactor; onClose: () => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Manage>("view");
  const [code, setCode] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["me"] });
  const fresh = useMutation({ mutationFn: () => newBackupCodes(code), onSuccess: () => setCode("") });
  const off = useMutation({ mutationFn: () => disableTwoFactor(code), onSuccess: async () => { await refresh(); onClose(); } });
  const close = () => {
    void refresh();
    onClose();
  };

  if (!twoFactor.on) {
    return (
      <Dialog open title="Set up two-step verification" onClose={close}>
        <SetupFlow onDone={close} />
      </Dialog>
    );
  }
  const required = twoFactor.requiredBy[0];
  const since = twoFactor.since ? new Date(twoFactor.since).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
  return (
    <Dialog open title="Two-step verification" onClose={close}>
      {mode === "codes" && fresh.data ? (
        <BackupCodes codes={fresh.data.backupCodes} done="Done" onDone={close} />
      ) : mode === "codes" || mode === "off" ? (
        <form
          className="stack2fa"
          onSubmit={(e) => {
            e.preventDefault();
            (mode === "codes" ? fresh : off).mutate();
          }}
        >
          <p className="muted small">
            {mode === "codes"
              ? "New codes replace the old ones, which stop working. Enter a code from your app to continue."
              : "Signing in will need only your password. Enter a code from your app, or a backup code, to confirm."}
          </p>
          <CodeField value={code} onChange={setCode} label={mode === "off" ? "Code or backup code" : "Code"} kind={mode === "off" ? "either" : "app"} autoFocus />
          <FormError message={(mode === "codes" ? fresh : off).error?.message} />
          <div className="dlg-act">
            <button type="button" className="btn text" onClick={() => setMode("view")}>Cancel</button>
            <button type="submit" className={mode === "off" ? "btn filled danger" : "btn filled"} disabled={!code.trim() || fresh.isPending || off.isPending}>
              {mode === "codes" ? "Get new codes" : "Turn off"}
            </button>
          </div>
        </form>
      ) : (
        <div className="stack2fa">
          <p className="note2fa ok">
            <Icon name="verified" size={18} />
            <span><b>On since {since}.</b> Vettora asks for a code from your app each time you sign in.</span>
          </p>
          <div className="row spread">
            <span>Backup codes<br /><span className="muted small">{twoFactor.backupCodesLeft} of 10 left</span></span>
            <button type="button" className="btn outlined" onClick={() => { setCode(""); setMode("codes"); }}>New backup codes</button>
          </div>
          <div className="row spread">
            <span>
              Turn off 2FA
              {required && <><br /><span className="muted small">{required} requires 2FA, so it stays on while you're a member there.</span></>}
            </span>
            <button type="button" className="btn outlined" disabled={!!required} onClick={() => { setCode(""); setMode("off"); }}>Turn off</button>
          </div>
          <div className="dlg-act">
            <button type="button" className="btn text" onClick={close}>Close</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
