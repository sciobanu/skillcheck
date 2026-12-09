import { useState } from "react";
import type { InvitationView } from "../../api";

/** One invitation: the project name (with its state) and a small menu of actions. */
export function InvitationChip({
  invitation,
  disabled,
  onCopy,
  onResend,
  onCancel,
}: {
  invitation: InvitationView;
  disabled: boolean;
  onCopy: () => void;
  onResend: () => void;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const stateLabel = invitation.state === "not_sent" ? "Not sent" : invitation.state === "expired" ? "Expired" : "";
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <span className="inv">
      <button
        type="button"
        className={`chip${invitation.state === "invited" ? "" : " warn"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {invitation.projectName}
        {stateLabel && <> · {stateLabel}</>}
      </button>
      {open && (
        <span role="menu" className="inv-menu">
          {invitation.state !== "expired" && (
            <button type="button" role="menuitem" className="btn text" disabled={disabled} onClick={pick(onCopy)}>Copy link</button>
          )}
          <button type="button" role="menuitem" className="btn text" disabled={disabled} onClick={pick(onResend)}>Resend email</button>
          <button type="button" role="menuitem" className="btn text danger" disabled={disabled} onClick={pick(onCancel)}>Cancel invitation</button>
        </span>
      )}
    </span>
  );
}
