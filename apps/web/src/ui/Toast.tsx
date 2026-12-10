import { useEffect, useState } from "react";

export type ToastMessage = { text: string; at: number };

/** A short message at the bottom of the screen that hides itself. A new `at` shows the same text again. */
export function Toast({ message }: { message: ToastMessage | null }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!message) return;
    setOn(true);
    const t = setTimeout(() => setOn(false), 3600);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <div className={`toast${on ? " on" : ""}`} role="status" aria-live="polite">
      {message?.text}
    </div>
  );
}
