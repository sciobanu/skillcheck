import { ActionIcon, Avatar, Badge, Box, Button, Group, Paper, ScrollArea, Table, Text, Title, Tooltip, VisuallyHidden } from "@mantine/core";
import type { MemberInvitation, Role } from "../../api";
import { Icon } from "../../ui/Icon";
import { MenuButton } from "../../ui/MenuButton";
import { ROLE_LABEL } from "../roles";
import { dm, dmy } from "./dates";

const DAY_MS = 24 * 60 * 60 * 1000;

const ROLE_COLOR = { owner: undefined, admin: "blue", member: "gray" } as const;

/** Owners and admins act on every invitation; members only on member-role ones they sent. */
const canAct = (i: MemberInvitation, me: { id: string; role: Role }) =>
  me.role !== "member" || (i.invitedBy.id === me.id && i.role === "member");

export function InvitationsTable({
  invitations,
  me,
  onCopy,
  onResend,
  onCancel,
}: {
  invitations: MemberInvitation[];
  me: { id: string; role: Role };
  onCopy: (i: MemberInvitation) => void;
  onResend: (i: MemberInvitation) => void;
  onCancel: (i: MemberInvitation) => void;
}) {
  const now = Date.now();
  return (
    <Box component="section" aria-labelledby="inv-h">
      <Title order={2} fz={18} id="inv-h" mb={4}>
        Invitations <Text span c="dimmed" fw={400} inherit>· {invitations.length}</Text>
      </Title>
      <Text size="sm" c="dimmed" mb="sm">Sent but not accepted yet. An invitation link works for 7 days.</Text>
      <Paper withBorder radius="lg" style={{ overflow: "hidden" }}>
        <ScrollArea type="auto">
          <Table miw={720}>
            <VisuallyHidden component="caption">Pending invitations</VisuallyHidden>
            <Table.Thead>
              <Table.Tr>
                <Table.Th scope="col">Email</Table.Th>
                <Table.Th scope="col">Role</Table.Th>
                <Table.Th scope="col">Invited</Table.Th>
                <Table.Th scope="col">Expires</Table.Th>
                <Table.Th scope="col" ta="right"><VisuallyHidden component="span">Actions</VisuallyHidden></Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {invitations.map((i) => {
                const expiry = new Date(i.expiresAt);
                const expired = i.state === "expired";
                const notSent = i.state === "not_sent";
                const days = Math.max(1, Math.ceil((expiry.getTime() - now) / DAY_MS));
                const allowed = canAct(i, me);
                return (
                  <Table.Tr key={i.id}>
                    <Table.Td>
                      <Group gap="sm" wrap="nowrap">
                        <Avatar size={32} radius="xl" variant="outline" aria-hidden="true" styles={{ root: { borderStyle: "dashed" } }}>
                          <Icon name="mail" size={18} />
                        </Avatar>
                        <Text fw={600}>{i.email}</Text>
                      </Group>
                    </Table.Td>
                    <Table.Td><Badge color={ROLE_COLOR[i.role]}>{ROLE_LABEL[i.role]}</Badge></Table.Td>
                    <Table.Td c="dimmed">
                      {i.sentAt ? `Invited ${dmy(new Date(i.sentAt))}` : <Badge color="yellow">Not sent</Badge>}
                      <br />
                      <Text span size="sm" inherit>by {i.invitedBy.name}</Text>
                    </Table.Td>
                    <Table.Td>
                      {expired ? (
                        <Badge color="red" leftSection={<Icon name="timer" size={12} />}>Expired {dm(expiry)}</Badge>
                      ) : (
                        <>
                          {dmy(expiry)}
                          <br />
                          <Text span size="sm" c="dimmed">in {days} {days === 1 ? "day" : "days"}</Text>
                        </>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {allowed && (
                        <Group gap={4} justify="flex-end" wrap="nowrap">
                          {(expired || notSent) && (
                            <Button variant="default" size="xs" onClick={() => onResend(i)}>Resend</Button>
                          )}
                          {!expired && (
                            <Tooltip label="Copy link">
                              <ActionIcon variant="subtle" size="lg" radius="xl" aria-label={`Copy invitation link for ${i.email}`} onClick={() => onCopy(i)}>
                                <Icon name="link" size={18} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          <MenuButton
                            variant="icon"
                            icon="more_vert"
                            label={`More actions for ${i.email}`}
                            align="end"
                            withinPortal
                            items={[
                              ...(expired || notSent ? [] : [{ label: "Resend", onSelect: () => onResend(i) }]),
                              { label: "Cancel invitation", danger: true, onSelect: () => onCancel(i) },
                            ]}
                          />
                        </Group>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Paper>
    </Box>
  );
}
