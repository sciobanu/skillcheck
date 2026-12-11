import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { PoweredBy } from "../ui/PoweredBy";
import { AI_TITLE, AUTH_FINE, AUTH_LEAD, CONSENT_TITLE, HERO_HEADLINE, HERO_HEADLINE_GRADIENT, HERO_PILL, KEEPS_TIME_TITLE, SAVED_TITLE } from "../brand/copy";

const CHECKS = [AI_TITLE, KEEPS_TIME_TITLE, SAVED_TITLE, CONSENT_TITLE];

/**
 * Two-panel auth layout: the brand panel on the left, the form card on the right. Below 900 px the panel shrinks
 * to a slim header with the mark. `brand={false}` keeps the plain centred card (candidate-facing pages): its header
 * is the company's logo and name (nothing until the company is known), and Vettora shows only in the footer.
 */
export function AuthCard({
  title,
  intro,
  brand = true,
  company,
  logoUrl,
  badge,
  children,
}: {
  title: string;
  /** Shown above the title, e.g. an icon tile. */
  badge?: ReactNode;
  intro?: string;
  brand?: boolean;
  /** The company a candidate page belongs to (with `brand={false}` only). */
  company?: string;
  logoUrl?: string | null;
  children: ReactNode;
}) {
  const card = (
    <div className="lcard">
      {!brand && company && (
        <div className="brandmark">
          {logoUrl && <img src={logoUrl} alt="" />}
          <span>{company}</span>
        </div>
      )}
      {badge}
      <h1>{title}</h1>
      {intro && <p className="muted">{intro}</p>}
      {children}
    </div>
  );
  if (!brand)
    return (
      <main className="login">
        {card}
        <PoweredBy />
      </main>
    );
  return (
    <div className="auth2">
      <aside className="auth2-brand">
        <div className="auth2-glow" aria-hidden="true" />
        <div className="auth2-mark">
          <img src="/brand/vettora-icon.svg" alt="Vettora" />
          <span>Vettora</span>
        </div>
        <div className="auth2-copy">
          <p className="auth2-pill">
            <span aria-hidden="true" />
            {HERO_PILL}
          </p>
          <p className="auth2-headline">
            {HERO_HEADLINE} <span>{HERO_HEADLINE_GRADIENT}</span>
          </p>
          <p className="auth2-lead">{AUTH_LEAD}</p>
          <ul className="auth2-checks">
            {CHECKS.map((c) => (
              <li key={c}>
                <span aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                {c}
              </li>
            ))}
          </ul>
        </div>
        <p className="auth2-fine">{AUTH_FINE}</p>
      </aside>
      <main className="auth2-main">{card}</main>
    </div>
  );
}

export function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="tf">
      <span>{label}</span>
      <input {...input} />
    </label>
  );
}

export const PASSWORDS_DIFFER = "The passwords don't match.";

/**
 * A new password and the same password again. Until both match, the repeat field is invalid, so the form's
 * `checkValidity()` fails and the browser won't submit it; the mismatch shows under the field once something is typed.
 */
export function NewPassword({
  label = "Password",
  hint = "At least 10 characters.",
  value,
  onChange,
}: {
  label?: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [again, setAgain] = useState("");
  const repeat = useRef<HTMLInputElement>(null);
  const id = useId();
  const differ = again !== value;
  useEffect(() => repeat.current?.setCustomValidity(differ ? PASSWORDS_DIFFER : ""), [differ]);
  const shown = differ && again !== "";
  return (
    <>
      <div className="tf">
        <label htmlFor={`${id}-pw`}>{label}</label>
        <input id={`${id}-pw`} type="password" autoComplete="new-password" required minLength={10} maxLength={200} aria-describedby={`${id}-hint`} value={value} onChange={(e) => onChange(e.target.value)} />
        <small id={`${id}-hint`} className="tf-hint">{hint}</small>
      </div>
      <div className="tf">
        <label htmlFor={`${id}-again`}>Repeat {label.toLowerCase()}</label>
        <input id={`${id}-again`} ref={repeat} type="password" autoComplete="new-password" required maxLength={200} aria-invalid={shown} aria-describedby={`${id}-again-hint`} value={again} onChange={(e) => setAgain(e.target.value)} />
        <small id={`${id}-again-hint`} className={shown ? "tf-hint tf-error" : "tf-hint"} role={shown ? "alert" : undefined}>
          {shown ? PASSWORDS_DIFFER : "Type it again so a typo doesn't lock you out."}
        </small>
      </div>
    </>
  );
}

export function FormError({ message }: { message?: string | undefined }) {
  return message ? (
    <p className="alert" role="alert">
      {message}
    </p>
  ) : null;
}

const FORBIDDEN = /[\x00-\x20\\]/;

/** Only same-origin paths are allowed as a post-sign-in target; anything else becomes /app. */
export function safeNext(next: string | null): string {
  const fallback = "/app";
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback;
  try {
    // Control characters and backslashes are stripped or rewritten by browsers, which can turn
    // "/<TAB>/host" into "//host", so reject them raw and percent-decoded.
    if (FORBIDDEN.test(next) || FORBIDDEN.test(decodeURIComponent(next))) return fallback;
    const u = new URL(next, window.location.origin);
    if (u.origin !== window.location.origin) return fallback;
    const path = u.pathname + u.search + u.hash;
    return /^\/(?![/\\])/.test(path) ? path : fallback;
  } catch {
    return fallback;
  }
}
