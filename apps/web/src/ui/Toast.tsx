import { Button, Notification } from "@mantine/core";
import { useEffect, useState } from "react";
import { CandidateIcon as Icon } from "./CandidateIcon";
import "./Toast.css";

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
      role="status"
      aria-live="polite"
      data-shown={on}
      className="toast-region"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
    >
      {message && (
        <Notification
          key={message.at}
          role="presentation"
          withCloseButton={false}
          withBorder
          color={message.tone === "success" ? "green" : undefined}
          icon={message.tone === "success" ? <Icon name="check" size={16} /> : undefined}
        >
          {message.text}
          {message.action && (
            <Button
              variant="subtle"
              size="xs"
              ml="sm"
              onClick={() => {
                message.action?.onClick();
                setOn(false);
              }}
            >
              {message.action.label}
            </Button>
          )}
        </Notification>
      )}
    </div>
  );
}
