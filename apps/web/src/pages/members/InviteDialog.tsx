import { Button, Group, Radio, Stack, Text } from "@mantine/core";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { inviteMember } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { Field, FormError } from "../AuthCard";
import { dmy } from "./dates";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const ROLES = [
  { id: "member", name: "Member", text: "Creates projects, invites candidates and reviews their results." },
  { id: "admin", name: "Admin", text: "Everything a member can do, plus inviting and removing members and changing the organization settings." },
] as const;

export type Sent = { email: string; link: string; emailSent: boolean };

/** The invite dialog. Render it only while open. Members may invite as Member only, so they get no role choice. */
export function InviteDialog({
  organization,
  canInviteAdmins,
  onSent,
  onClose,
}: {
  organization: string | undefined;
  canInviteAdmins: boolean;
  onSent: (sent: Sent) => void;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [until] = useState(() => dmy(new Date(Date.now() + WEEK_MS)));

  const send = useMutation({
    mutationFn: (b: { email: string; role: "member" | "admin" }) => inviteMember(b.email, b.role),
    onSuccess: (r, b) => {
      onSent({ email: b.email, link: r.link, emailSent: r.emailSent });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate({ email, role: canInviteAdmins ? role : "member" });
  };

  return (
    <Dialog open title="Invite a member" size={512} onClose={onClose}>
      <form onSubmit={submit}>
        <Text c="dimmed" mb="md">They get an email with a link to join {organization}.</Text>
        <FormError message={send.error?.message} />
        <Field label="Email" type="email" autoComplete="off" required data-autofocus value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
        {canInviteAdmins ? (
          <Radio.Group name="role" label="Role" value={role} onChange={(v) => setRole(v as "member" | "admin")} mb="md">
            <Stack gap="xs" mt="xs">
              {ROLES.map((r) => (
                <Radio.Card key={r.id} value={r.id} p="sm" tabIndex={role === r.id ? 0 : -1}>
                  <Group wrap="nowrap" align="flex-start" gap="sm">
                    <Radio.Indicator mt={2} />
                    <div>
                      <Text fw={500} size="sm">{r.name}</Text>
                      <Text c="dimmed" size="sm">{r.text}</Text>
                    </div>
                  </Group>
                </Radio.Card>
              ))}
            </Stack>
          </Radio.Group>
        ) : (
          <Text c="dimmed" mb="md">They join as a member.</Text>
        )}
        <Group gap={8} wrap="nowrap" align="center">
          <Icon name="timer" size={16} />
          <Text size="sm" c="dimmed">The link works for 7 days, until {until}.</Text>
        </Group>
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button type="submit" leftSection={<Icon name="send" size={18} />} loading={send.isPending}>Send invitation</Button>
        </Group>
      </form>
    </Dialog>
  );
}
