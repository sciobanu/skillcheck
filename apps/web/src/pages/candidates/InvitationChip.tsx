import { useState } from "react";
import type { InvitationView } from "../../api";

/** One invitation: the project name (with its state) and a small menu of actions. */
export function InvitationChip({
  invitation,
  disabled,
  onCopy,
  onResend,
  onRetake,
  onCancel,
}: {
  invitation: InvitationView;
  disabled: boolean;
  onCopy: () => void;
  onResend: () => void;
  onRetake: () => void;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { state, score, attempts } = invitation;
  const total = score ? `${score.total}/${score.max}` : "";
  // A retake waiting makes the state link-based, but the view still carries the last score.
  const stateLabel =
    state === "not_sent"
      ? "Not sent"
      : state === "expired"
        ? "Expired"
        : state === "in_progress"
          ? "In progress"
          : state === "submitted"
            ? `Submitted${total ? ` · ${total}` : ""}${attempts > 1 ? ` · ${attempts} attempts` : ""}`
            : "";
  const lastScore = (state === "invited" || state === "not_sent" || state === "expired") && attempts > 0 && total ? `last score ${total}` : "";
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <span className="inv">
      <button
        type="button"
        className={`chip${state === "invited" || state === "in_progress" || state === "submitted" ? "" : " warn"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {invitation.projectName}
        {stateLabel && <> · {stateLabel}</>}
        {lastScore && <> · {lastScore}</>}
      </button>
      {open && (
        <span role="menu" className="inv-menu">
          {state !== "expired" && (
            <button type="button" role="menuitem" className="btn text" disabled={disabled} onClick={pick(onCopy)}>Copy link</button>
          )}
          {state === "submitted" && invitation.retakesLeft === 0 && (
            <button type="button" role="menuitem" className="btn text" disabled={disabled} onClick={pick(onRetake)}>Allow retake</button>
          )}
          <button type="button" role="menuitem" className="btn text" disabled={disabled} onClick={pick(onResend)}>Resend email</button>
          <button type="button" role="menuitem" className="btn text danger" disabled={disabled} onClick={pick(onCancel)}>Cancel invitation</button>
        </span>
      )}
    </span>
  );
}
