import { useEffect, useRef, type ReactNode } from "react";

export function Dialog({
  open,
  title,
  onClose,
  children,
  lead,
  className,
  dismissible = true,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Shown above the title, for example a status icon. */
  lead?: ReactNode;
  className?: string;
  /** When false, Escape doesn't close the dialog (while work is running). */
  dismissible?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={className}
      onClose={onClose}
      onCancel={(e) => {
        if (!dismissible) e.preventDefault();
      }}
    >
      {open && (
        <div className="dlg-in">
          {lead}
          <h2>{title}</h2>
          {children}
        </div>
      )}
    </dialog>
  );
}
