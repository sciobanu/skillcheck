import { Button, Group, Text } from "@mantine/core";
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
      <Text c="dimmed">{text}</Text>
      <Group justify="flex-end" gap="xs" mt="lg">
        <Button variant="default" onClick={onClose}>Cancel</Button>
        <Button
          color={danger ? "red" : go ? "green" : undefined}
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </Button>
      </Group>
    </Dialog>
  );
}
