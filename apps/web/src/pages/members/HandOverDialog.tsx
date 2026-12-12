import { Button, Group, Text, TextInput } from "@mantine/core";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { transferOwnership } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";

/** The owner hands the organization over; the password confirms it is them. Closes once it's done. */
export function HandOverDialog({
  member,
  onDone,
  onClose,
}: {
  member: { userId: string; name: string };
  onDone: () => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const handOver = useMutation({
    mutationFn: () => transferOwnership(member.userId, password),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    handOver.mutate();
  };
  return (
    <Dialog open title="Make owner" onClose={onClose}>
      <form onSubmit={submit}>
        <Text c="dimmed" mb="md">{`Make ${member.name} the owner? You will become an admin.`}</Text>
        <TextInput
          type="password"
          label="Your password"
          autoComplete="current-password"
          data-autofocus
          mb="md"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        <FormError message={handOver.error?.message} />
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!password} loading={handOver.isPending}>Make owner</Button>
        </Group>
      </form>
    </Dialog>
  );
}
