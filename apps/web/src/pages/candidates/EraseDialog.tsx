import { Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { eraseCandidate } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";

/**
 * "Delete everything about this email address": the answer is the same whether or not a candidate had it.
 * `erase` defaults to the current workspace's route.
 */
export function EraseDialog({
  onClose,
  onErased,
  erase: eraseFn = eraseCandidate,
}: {
  onClose: () => void;
  onErased: (email: string) => void;
  erase?: (email: string) => Promise<unknown>;
}) {
  const [email, setEmail] = useState("");
  const erase = useMutation({ mutationFn: eraseFn, onSuccess: (_, sent) => onErased(sent) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    erase.mutate(email.trim());
  };
  return (
    <Dialog open title="Delete everything about an email address" onClose={onClose}>
      <form onSubmit={submit}>
        <Stack gap="md">
          <Text c="dimmed">
            Deletes the candidate with this email address, with their invitations, answers and decisions. This can't be undone.
            Copies in backups are gone within 30 days.
          </Text>
          <TextInput
            label="Email address"
            data-autofocus
            type="email"
            required
            withAsterisk={false}
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <FormError message={erase.error?.message} />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button color="red" type="submit" loading={erase.isPending}>Delete everything</Button>
          </Group>
        </Stack>
      </form>
    </Dialog>
  );
}
