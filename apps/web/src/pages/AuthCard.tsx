import type { InputHTMLAttributes, ReactNode } from "react";

export function AuthCard({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main className="login">
      <div className="lcard">
        <div className="brandmark">
          <span className="ms" aria-hidden="true">fact_check</span>
          <span>SkillCheck</span>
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

/** Only same-origin paths are allowed as a post-sign-in target. */
export function safeNext(next: string | null): string {
  return next && /^\/(?![/\\])/.test(next) ? next : "/app";
}
