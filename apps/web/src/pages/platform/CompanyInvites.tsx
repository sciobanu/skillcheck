import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionIcon, Badge, Button, Group, ScrollArea, Table, Text, TextInput, Tooltip } from "@mantine/core";
import { useState, type FormEvent } from "react";
import {
  cancelCompanyInvitation,
  getCompanyInvitations,
  inviteCompany,
  resendCompanyInvitation,
  type CompanyInvitation,
} from "../../api";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";
import { Section } from "./Section";

const STATUS: Record<CompanyInvitation["status"], [label: string, color: string]> = {
  pending: ["Invited", "blue"],
  not_sent: ["Not sent", "yellow"],
  expired: ["Expired", "gray"],
  joined: ["Joined", "green"],
  cancelled: ["Cancelled", "gray"],
};
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const open = (i: CompanyInvitation) => i.status === "pending" || i.status === "not_sent" || i.status === "expired";

/** The platform admin's invitations to companies to create their own organization. */
export function CompanyInvites({ onMessage, onError }: { onMessage: (text: string) => void; onError: (text: string) => void }) {
  const qc = useQueryClient();
  const [inviting, setInviting] = useState(false);
  const [cancelling, setCancelling] = useState<CompanyInvitation | null>(null);
  const list = useQuery({ queryKey: ["company-invitations"], queryFn: getCompanyInvitations });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["company-invitations"] });
    void qc.invalidateQueries({ queryKey: ["platform-activity"] });
  };
  const sentText = (i: CompanyInvitation, emailSent: boolean) =>
    emailSent ? `Invitation sent to ${i.email}.` : `The invitation to ${i.companyName} was saved, but the email could not be sent. Try Resend.`;

  const resend = useMutation({
    mutationFn: (i: CompanyInvitation) => resendCompanyInvitation(i.id),
    onSuccess: (r) => {
      (r.emailSent ? onMessage : onError)(sentText(r.invitation, r.emailSent));
      refresh();
    },
    onError: (e: Error) => onError(e.message),
  });
  const cancel = useMutation({
    mutationFn: (i: CompanyInvitation) => cancelCompanyInvitation(i.id),
    onSuccess: (_, i) => {
      setCancelling(null);
      onMessage(`The invitation to ${i.companyName} is cancelled.`);
      refresh();
    },
    onError: (e: Error) => {
      setCancelling(null);
      onError(e.message);
    },
  });
  const busy = resend.isPending || cancel.isPending;
  const rows = list.data ?? [];
  const openCount = rows.filter(open).length;
  const joined = rows.filter((i) => i.status === "joined").length;
  const summary = list.data && (rows.length === 0 ? "None yet" : `${openCount} open · ${joined} joined`);

  return (
    <Section title="Company invitations" summary={summary}>
      <Group justify="space-between" gap="sm" mb="md">
        <Text c="dimmed">Invite a company to create its own organization. The link fills in their email and company name.</Text>
        <Button leftSection={<Icon name="send" size={18} />} onClick={() => setInviting(true)}>
          Invite a company
        </Button>
      </Group>
      <FormError message={list.error?.message} />
      {rows.length > 0 && (
        <ScrollArea type="auto">
          <Table aria-label="Company invitations" miw={760}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th scope="col">Company</Table.Th>
                <Table.Th scope="col">Contact</Table.Th>
                <Table.Th scope="col">Status</Table.Th>
                <Table.Th scope="col">Sent</Table.Th>
                <Table.Th scope="col" ta="right">Actions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((i) => (
                <Table.Tr key={i.id}>
                  <Table.Td fw={600}>{i.companyName}</Table.Td>
                  <Table.Td style={{ overflowWrap: "anywhere" }}>
                    {i.contactName && <>{i.contactName} · </>}
                    <Text span c="dimmed">{i.email}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={STATUS[i.status][1]}>{STATUS[i.status][0]}</Badge>
                    {i.status === "pending" && <Text span size="sm" c="dimmed"> until {day(i.expiresAt)}</Text>}
                    {i.status === "joined" && i.acceptedAt && <Text span size="sm" c="dimmed"> {day(i.acceptedAt)}</Text>}
                  </Table.Td>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>{i.sentAt ? day(i.sentAt) : <Text span c="dimmed">—</Text>}</Table.Td>
                  <Table.Td>
                    {open(i) && (
                      <Group gap={2} justify="flex-end" wrap="nowrap">
                        <Tooltip label="Resend">
                          <ActionIcon variant="subtle" size="lg" radius="xl" aria-label={`Resend the invitation to ${i.companyName}`} disabled={busy} onClick={() => resend.mutate(i)}>
                            <Icon name="mail" size={18} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label="Cancel">
                          <ActionIcon variant="subtle" color="red" size="lg" radius="xl" aria-label={`Cancel the invitation to ${i.companyName}`} disabled={busy} onClick={() => setCancelling(i)}>
                            <Icon name="cancel" size={18} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}
      {list.isSuccess && rows.length === 0 && <Text c="dimmed">No company invited yet.</Text>}
      {inviting && (
        <InviteCompanyDialog
          onClose={() => setInviting(false)}
          onSent={(i, emailSent) => {
            setInviting(false);
            (emailSent ? onMessage : onError)(sentText(i, emailSent));
            refresh();
          }}
        />
      )}
      {cancelling && (
        <ConfirmDialog
          title="Cancel invitation"
          text={`Cancel the invitation to ${cancelling.companyName}? The link stops working.`}
          confirmLabel="Cancel invitation"
          danger
          onConfirm={() => cancel.mutate(cancelling)}
          onClose={() => setCancelling(null)}
        />
      )}
    </Section>
  );
}

function InviteCompanyDialog({ onClose, onSent }: { onClose: () => void; onSent: (i: CompanyInvitation, emailSent: boolean) => void }) {
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const send = useMutation({
    mutationFn: () => inviteCompany({ companyName: companyName.trim(), contactName: contactName.trim(), email: email.trim() }),
    onSuccess: (r) => onSent(r.invitation, r.emailSent),
    onError: (e: Error) => setError(e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) return setError("Enter the company's name.");
    if (!email.trim()) return setError("Enter the contact's email.");
    setError(undefined);
    send.mutate();
  };
  return (
    <Dialog open title="Invite a company" size={512} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <TextInput label="Company name" data-autofocus value={companyName} maxLength={100} mb="sm" onChange={(e) => setCompanyName(e.target.value)} />
        <TextInput label="Contact's first name (optional)" value={contactName} maxLength={60} mb="sm" onChange={(e) => setContactName(e.target.value)} />
        <TextInput label="Contact's email" type="email" value={email} maxLength={254} mb="sm" onChange={(e) => setEmail(e.target.value)} />
        <Text size="sm" c="dimmed" mb="md">They get an email with a link to create the organization. The link works for 7 days.</Text>
        <FormError message={error} />
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={send.isPending}>Send invitation</Button>
        </Group>
      </form>
    </Dialog>
  );
}
