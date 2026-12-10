import type { InputHTMLAttributes, ReactNode } from "react";
import { Icon } from "../ui/Icon";

export function AuthCard({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main className="login">
      <div className="lcard">
        <div className="brandmark">
          <Icon name="fact_check" />
          <span>Vettora</span>
        </div>
        <h1>{title}</h1>
        {intro && <p className="muted">{intro}</p>}
        {children}
      </div>
    </main>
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
