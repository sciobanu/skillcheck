import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { setupPlatformMfa, verifyPlatformMfa } from "../../api";
import { FormError } from "../AuthCard";

/**
 * In front of the platform: the operator sets up an authenticator app once, then enters a code from it in each
 * session (the code holds for 12 hours).
 */
export function PlatformUnlock({ state }: { state: "setup" | "code" }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const setup = useMutation({ mutationFn: setupPlatformMfa });
  const verify = useMutation({
    mutationFn: () => verifyPlatformMfa(code),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    verify.mutate();
  };
  const askCode = state === "code" || setup.isSuccess;

  return (
    <section className="card settings-card" style={{ maxWidth: 520 }}>
      <h2>{state === "setup" ? "Set up an authenticator" : "Enter your code"}</h2>
      {state === "setup" && (
        <>
          <p className="muted small">
            The platform needs a code from an authenticator app on your phone, such as Google Authenticator, Microsoft
            Authenticator or 1Password.
          </p>
          {setup.data ? (
            <>
              <p className="small">Add this key to the app, then type the code it shows.</p>
              <p style={{ font: "18px/1.5 'Roboto Mono',ui-monospace,monospace", letterSpacing: 1 }}>{setup.data.secret.match(/.{1,4}/g)!.join(" ")}</p>
              <p className="small">
                <a href={setup.data.uri}>Open in authenticator app</a>
              </p>
            </>
          ) : (
            <div className="row">
              <button type="button" className="btn filled" disabled={setup.isPending} onClick={() => setup.mutate()}>
                Set up authenticator
              </button>
            </div>
          )}
          <FormError message={setup.error?.message} />
        </>
      )}
      {askCode && (
        <form onSubmit={submit}>
          {state === "code" && <p className="muted small">Enter the 6-digit code from your authenticator app.</p>}
          <label className="tf">
            <span>Code</span>
            <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <FormError message={verify.error?.message} />
          <div className="row end">
            <button type="submit" className="btn filled" disabled={!code.trim() || verify.isPending}>Continue</button>
          </div>
        </form>
      )}
    </section>
  );
}
