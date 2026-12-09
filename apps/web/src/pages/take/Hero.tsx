import type { ReactNode } from "react";

/** The gradient header of the candidate pages, headed by the company's name. */
export function Hero({ company, children }: { company: string; children: ReactNode }) {
  return (
    <section className="hero">
      <div className="hero-in">
        <div className="brandmark">
          <span className="ms" aria-hidden="true">fact_check</span>
          <span>{company}</span>
        </div>
        {children}
      </div>
      <i className="blob b1" />
      <i className="blob b2" />
      <i className="blob b3" />
    </section>
  );
}
