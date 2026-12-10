import { useId, useState, type ReactNode } from "react";
import { Icon } from "../../ui/Icon";

/**
 * A Platform section that opens and closes; closed at first. The header shows the title and a one-line summary, so the
 * page reads at a glance. The body stays mounted while closed (its search and page are kept).
 */
export function Section({ title, summary, children }: { title: string; summary?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className={open ? "cs open" : "cs"} aria-labelledby={`${id}-t`}>
      <h2 className="cs-hd">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-b`}
          aria-labelledby={`${id}-t`}
          aria-describedby={summary ? `${id}-s` : undefined}
          onClick={() => setOpen((o) => !o)}
        >
          <span id={`${id}-t`} className="cs-t">{title}</span>
          {summary && <span id={`${id}-s`} className="cs-s">{summary}</span>}
          <Icon name="chevron_down" />
        </button>
      </h2>
      <div id={`${id}-b`} className="cs-b" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
