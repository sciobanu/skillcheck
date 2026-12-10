import type { ReactNode } from "react";
import { Icon } from "../../ui/Icon";

/**
 * The gradient header of the candidate pages, headed by the company's logo (when it has one) and name.
 * `mini` is the small version the settings preview shows.
 */
export function Hero({
  company,
  logoUrl,
  mini,
  children,
}: {
  company: string;
  logoUrl?: string | null | undefined;
  mini?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={mini ? "hero mini" : "hero"}>
      <div className="hero-in">
        <div className="brandmark">
          {logoUrl ? <img src={logoUrl} alt="" /> : <Icon name="fact_check" />}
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
