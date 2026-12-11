import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon, type IconName } from "./Icon";

export type MenuItem =
  | {
      label: string;
      icon?: IconName;
      onSelect: () => void;
      checked?: boolean;
      count?: number;
      danger?: boolean;
      disabled?: boolean;
      hint?: string;
      /** A status chip at the end of the item, e.g. "On" / "Off". */
      chip?: { label: string; tone: "ok" | "warn" };
    }
  | { separator: true }
  | { heading: string; sub?: string };

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

/**
 * A button that opens a popover menu. Items with `checked` set are radio items (a filter's choices).
 * Keyboard: Enter, Space or ArrowDown opens; arrows move; Escape closes and returns focus to the button.
 */
export function MenuButton({
  label,
  icon,
  items,
  variant = "pill",
  align = "start",
  ariaLabel,
  dot,
}: {
  label: string;
  icon?: IconName;
  items: MenuItem[];
  variant?: "pill" | "icon" | "profile";
  align?: "start" | "end";
  ariaLabel?: string;
  /** For the profile variant: a small dot on the avatar, with this text as its tooltip (e.g. "2FA is off"). */
  dot?: string;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const buttonId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const enabled = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]:not(:disabled)") ?? [])];

  useEffect(() => {
    if (!open) return;
    const all = enabled();
    (all.find((b) => b.getAttribute("aria-checked") === "true") ?? all[0])?.focus();
    const outside = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const onMenuKey = (e: KeyboardEvent) => {
    const all = enabled();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus();
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? -1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") setOpen(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  return (
    <div className="mb" ref={wrap}>
      <button
        ref={button}
        id={buttonId}
        type="button"
        className={variant === "icon" ? "icon-btn" : `mb-${variant}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel ?? (variant === "icon" ? label : undefined)}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      >
        {variant === "profile" && (
          <span className="av s" aria-hidden="true">
            {initials(label)}
            {dot && <span className="av-dot" title={dot} />}
          </span>
        )}
        {icon && <Icon name={icon} />}
        {variant !== "icon" && <span>{label}</span>}
        {variant !== "icon" && <Icon name="chevron_down" className="mb-chev" />}
      </button>
      {open && (
        <div id={menuId} ref={menu} role="menu" aria-labelledby={buttonId} className={`menu${align === "end" ? " end" : ""}`} onKeyDown={onMenuKey}>
          {items.map((item, i) => {
            if ("separator" in item) return <div key={i} role="separator" className="menu-sep" />;
            if ("heading" in item)
              return (
                <div key={i} role="presentation" className="menu-hd">
                  <b>{item.heading}</b>
                  {item.sub && <span title={item.sub}>{item.sub}</span>}
                </div>
              );
            const radio = item.checked !== undefined;
            return (
              <button
                key={i}
                type="button"
                role={radio ? "menuitemradio" : "menuitem"}
                aria-checked={radio ? item.checked : undefined}
                aria-describedby={item.hint ? `${menuId}-h${i}` : undefined}
                aria-label={
                  item.count !== undefined
                    ? `${item.label} (${item.count})`
                    : item.chip
                      ? `${item.label}: ${item.chip.label}`
                      : item.hint
                        ? item.label
                        : undefined
                }
                tabIndex={-1}
                disabled={item.disabled}
                className={`mi${item.danger ? " danger" : ""}`}
                onClick={() => {
                  close();
                  item.onSelect();
                }}
              >
                {radio ? (item.checked ? <Icon name="check" className="chk" /> : <span className="mi-sp" />) : item.icon && <Icon name={item.icon} />}
                {item.hint ? (
                  <span className="mi-t">
                    <span>{item.label}</span>
                    <small id={`${menuId}-h${i}`}>{item.hint}</small>
                  </span>
                ) : (
                  <span>{item.label}</span>
                )}
                {item.count !== undefined && <span className="ct">{item.count}</span>}
                {item.chip && <span className={`chip s mi-chip ${item.chip.tone}`}>{item.chip.label}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
