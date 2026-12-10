import { createContext, useContext, type ReactNode } from "react";
import "./legal.css";

export const PLACEHOLDER_WARNING = "Placeholder. This text has not been reviewed by a lawyer and is not in force yet.";

/** Where the header's link goes back to: the public site's home page, or the app (see LegalRoute). */
export const LegalHome = createContext("/");

/** Frame of every legal page: a header linking back, then the placeholder warning, the title and the text. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  const home = useContext(LegalHome);
  return (
    <>
      <header className="legal-header">
        <a href={home}>Vettora</a>
      </header>
      <main className="legal">
        <p className="legal-warning" role="note">
          {PLACEHOLDER_WARNING}
        </p>
        <h1>{title}</h1>
        <p className="legal-updated">Last updated: {updated}</p>
        {children}
      </main>
    </>
  );
}
