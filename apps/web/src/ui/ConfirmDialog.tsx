import { Dialog } from "./Dialog";

/** The prototype's `ask`: a question with Cancel and a confirm button. Render it only while asking. */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  danger,
  go,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  /** A green confirm button, for starting something. */
  go?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open title={title} onClose={onClose}>
      <p className="muted">{text}</p>
      <div className="dlg-act">
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className={`btn filled${danger ? " danger" : ""}${go ? " go" : ""}`}
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
