import type { ReactNode } from "react";
import "./legal.css";

export const PLACEHOLDER_WARNING = "Placeholder. This text has not been reviewed by a lawyer and is not in force yet.";

/** Frame of every legal page: the placeholder warning first, then the title and the text. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="legal">
      <p className="legal-warning" role="note">
        {PLACEHOLDER_WARNING}
      </p>
      <h1>{title}</h1>
      <p className="legal-updated">Last updated: {updated}</p>
      {children}
    </main>
  );
}
