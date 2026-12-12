import { Modal, Title, type MantineSize } from "@mantine/core";
import { useLayoutEffect, useRef, type ReactNode } from "react";

export function Dialog({
  open,
  title,
  ariaLabel,
  onClose,
  children,
  lead,
  className,
  dismissible = true,
  size = 600,
}: {
  open: boolean;
  title: string;
  /** The accessible name, when it must differ from the visible title. */
  ariaLabel?: string;
  onClose: () => void;
  children: ReactNode;
  /** Shown above the title, for example a status icon. */
  lead?: ReactNode;
  className?: string;
  /** When false, Escape doesn't close the dialog (while work is running). */
  dismissible?: boolean;
  size?: MantineSize | number;
}) {
  const content = useRef<HTMLDivElement>(null);

  // Mantine only restores focus when `open` changes while mounted; most callers mount the dialog
  // already open, so remember the opener here, before focus moves into the dialog.
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    return () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || !!content.current?.contains(active);
      if (lost && opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open]);

  return (
    <Modal.Root
      opened={open}
      onClose={onClose}
      size={size}
      closeOnClickOutside={false}
      closeOnEscape={dismissible}
      returnFocus
      centered
    >
      <Modal.Overlay data-testid="dialog-overlay" />
      <Modal.Content ref={content} className={className} aria-label={ariaLabel ?? title}>
        <Modal.Body p="lg">
          {lead}
          <Title order={2} mb="sm">{title}</Title>
          {children}
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}
