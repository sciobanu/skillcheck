import { useEffect, useState } from "react";

export type ToastMessage = { text: string; at: number };

/**
 * A short message at the bottom of the screen that hides itself. The live region stays in place and its text is
 * replaced (keyed by `at`), so the same text shown again is announced again.
 */
export function Toast({ message }: { message: ToastMessage | null }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!message) {
      setOn(false);
      return;
    }
    setOn(true);
    const t = setTimeout(() => setOn(false), 3600);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <div className={`toast${on ? " on" : ""}`} role="status" aria-live="polite">
      {message && <span key={message.at}>{message.text}</span>}
    </div>
  );
}
