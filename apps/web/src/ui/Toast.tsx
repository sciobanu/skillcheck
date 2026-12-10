import { Fragment, useEffect, useState } from "react";
import { Icon } from "./Icon";

export type ToastMessage = {
  text: string;
  at: number;
  tone?: "success" | "info";
  action?: { label: string; onClick: () => void };
};

const SHOWN_MS = 6000;

/**
 * A short message at the bottom of the screen that hides itself after 6 s; the timer waits while the toast has
 * hover or focus. The live region stays in place and its text is replaced (keyed by `at`), so the same text shown
 * again is announced again.
 */
export function Toast({ message }: { message: ToastMessage | null }) {
  const [on, setOn] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const held = hover || focus;

  useEffect(() => {
    setOn(message !== null);
    setHover(false);
    setFocus(false);
  }, [message]);

  useEffect(() => {
    if (!on || held) return;
    const t = setTimeout(() => setOn(false), SHOWN_MS);
    return () => clearTimeout(t);
  }, [on, held]);

  return (
    <div
      className={`toast${on ? " on" : ""}`}
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
    >
      {message && (
        <Fragment key={message.at}>
          {message.tone === "success" && (
            <span className="toast-ok" aria-hidden="true">
              <Icon name="check" />
            </span>
          )}
          <span>{message.text}</span>
          {message.action && (
            <button
              type="button"
              className="toast-act"
              onClick={() => {
                message.action?.onClick();
                setOn(false);
              }}
            >
              {message.action.label}
            </button>
          )}
        </Fragment>
      )}
    </div>
  );
}
