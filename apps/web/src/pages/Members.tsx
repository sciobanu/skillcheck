import { Avatar, Badge, Box, Button, Group, Paper, ScrollArea, Table, Text, Title, Tooltip, VisuallyHidden, type MantineColor } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  cancelMemberInvitation,
  changeRole,
  getMembers,
  listMemberInvitations,
  memberInvitationLink,
  removeMember,
  resendMemberConfirmation,
  resendMemberInvitation,
  type Member,
  type MemberInvitation,
  type Role,
} from "../api";
import { useMe } from "../shell/useMe";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { writeClipboardText } from "../ui/clipboard";
import { Icon } from "../ui/Icon";
import { MenuButton, initials, type MenuItem } from "../ui/MenuButton";
import { Toast, type ToastMessage } from "../ui/Toast";
import { FormError } from "./AuthCard";
import { dmy } from "./members/dates";
import { InvitationsTable } from "./members/InvitationsTable";
import { HandOverDialog } from "./members/HandOverDialog";
import { InviteDialog, type Sent } from "./members/InviteDialog";
import { ROLE_LABEL } from "./roles";

const ROLE_COLOR: Record<Role, MantineColor | undefined> = { owner: undefined, admin: "blue", member: "gray" };

const joined = (iso: string) => dmy(new Date(iso));

const NOT_SENT = "Invitation saved, but the email couldn't be sent. Resend it or copy the link and send it yourself.";

type Asking = { title: string; text: string; confirmLabel: string; danger?: boolean; onConfirm: () => void };

export function Members() {
  const qc = useQueryClient();
  const me = useMe().data!;
  const workspaceId = me.currentWorkspaceId;
  const workspace = me.workspaces.find((w) => w.id === workspaceId);
  const myRole = workspace?.role ?? "member";
  const [inviting, setInviting] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [handingOver, setHandingOver] = useState<{ userId: string; name: string } | null>(null);
  const [message, setMessage] = useState<ToastMessage | null>(null);

  const members = useQuery({ queryKey: ["members", workspaceId], queryFn: getMembers });
  const invitations = useQuery({ queryKey: ["member-invitations", workspaceId], queryFn: listMemberInvitations });
  // The server sends whether each member has 2FA on to owners and admins only.
  const showTwoFactor = members.data?.some((m) => m.twoFactor !== undefined) ?? false;
  const refresh = () => qc.invalidateQueries();
  const tell = (text: string) => setMessage({ text, at: Date.now(), tone: "success" });
  const copyLink = (getLink: () => Promise<string>, done: string) =>
    writeClipboardText(getLink).then(
      () => tell(done),
      () => setMessage({ text: "The link couldn't be copied.", at: Date.now(), tone: "info" }),
    );

  const onSent = (s: Sent) => {
    void refresh();
    const action = { label: "Copy link", onClick: () => void copyLink(() => Promise.resolve(s.link), "Link copied") };
    setMessage(
      s.emailSent
        ? { text: `Invitation sent to ${s.email}`, at: Date.now(), tone: "success", action }
        : { text: NOT_SENT, at: Date.now(), tone: "info", action },
    );
  };
  const resend = useMutation({
    mutationFn: (i: MemberInvitation) => resendMemberInvitation(i.id),
    onSuccess: (r) => {
      void refresh();
      setMessage(
        r.emailSent
          ? { text: `Invitation sent to ${r.invitation.email}`, at: Date.now(), tone: "success" }
          : { text: NOT_SENT, at: Date.now(), tone: "info" },
      );
    },
  });
  const cancel = useMutation({
    mutationFn: (i: MemberInvitation) => cancelMemberInvitation(i.id),
    onSuccess: (_r, i) => {
      void refresh();
      tell(`Invitation to ${i.email} canceled.`);
    },
  });
  const remove = useMutation({
    mutationFn: ({ userId }: { userId: string; name: string }) => removeMember(userId),
    onSuccess: (_r, v) => {
      void refresh();
      if (v.userId !== me.user.id) tell(`${v.name} was removed from the organization.`);
    },
  });
  const remind = useMutation({
    mutationFn: (m: Member) => resendMemberConfirmation(m.userId),
    onSuccess: (_r, m) => tell(`Invitation sent again to ${m.email}.`),
  });
  const setRole = useMutation({
    mutationFn: changeRole,
    onSuccess: (_r, v) => {
      void refresh();
      tell(`${members.data?.find((m) => m.userId === v.userId)?.name ?? "The member"} is now ${v.role === "admin" ? "an admin" : "a member"}.`);
    },
  });
  const error = remove.error ?? setRole.error ?? resend.error ?? remind.error ?? cancel.error ?? members.error ?? invitations.error;

  const menuFor = (m: Member): MenuItem[] => {
    if (m.userId === me.user.id) {
      if (m.role === "owner") return [];
      return [
        {
          label: "Leave",
          danger: true,
          onSelect: () =>
            setAsking({ title: "Leave organization", text: "Leave this organization?", confirmLabel: "Leave", danger: true, onConfirm: () => remove.mutate({ userId: m.userId, name: m.name }) }),
        },
      ];
    }
    if (myRole === "member") return [];
    // Anyone who joined but hasn't confirmed their email can be sent the invitation again.
    const reminder: MenuItem[] = m.emailConfirmed ? [] : [{ label: "Resend invitation", onSelect: () => remind.mutate(m) }];
    if (m.role === "owner") return reminder;
    const items: MenuItem[] = [
      ...reminder,
      m.role === "admin"
        ? { label: "Make member", onSelect: () => setRole.mutate({ userId: m.userId, role: "member" }) }
        : { label: "Make admin", onSelect: () => setRole.mutate({ userId: m.userId, role: "admin" }) },
    ];
    if (myRole === "owner")
      items.push({
        label: "Make owner",
        onSelect: () => setHandingOver({ userId: m.userId, name: m.name }),
      });
    items.push({
      label: "Remove",
      danger: true,
      onSelect: () =>
        setAsking({
          title: "Remove member",
          text: `Remove ${m.name} from this organization?`,
          confirmLabel: "Remove",
          danger: true,
          onConfirm: () => remove.mutate({ userId: m.userId, name: m.name }),
        }),
    });
    return items;
  };

  return (
    <>
      <Group justify="space-between" align="flex-end" gap="md" mt="xs" mb="xl">
        <Box>
          <Title order={1} fz={28}>Members</Title>
          <Text c="dimmed">People who can manage projects and candidates in {workspace?.name}.</Text>
        </Box>
        <Button leftSection={<Icon name="person_add" />} onClick={() => setInviting(true)}>
          Invite member
        </Button>
      </Group>
      <FormError message={error?.message} />
      <Box component="section" aria-labelledby="members-h" mb={32}>
        <Title order={2} fz={18} id="members-h" mb="sm">
          Members <Text span c="dimmed" fw={400} inherit>· {members.data?.length ?? 0}</Text>
        </Title>
        <Paper withBorder radius="lg" style={{ overflow: "hidden" }}>
          <ScrollArea type="auto">
            <Table miw={640}>
              <VisuallyHidden component="caption">Organization members</VisuallyHidden>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th scope="col">Member</Table.Th>
                  <Table.Th scope="col">Role</Table.Th>
                  {showTwoFactor && <Table.Th scope="col">2FA</Table.Th>}
                  <Table.Th scope="col">Joined</Table.Th>
                  <Table.Th scope="col" ta="right"><VisuallyHidden component="span">Actions</VisuallyHidden></Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {members.data?.map((m) => {
                  const items = menuFor(m);
                  return (
                    <Table.Tr key={m.userId}>
                      <Table.Td>
                        <Group gap="sm" wrap="nowrap">
                          <Avatar size={32} radius="xl" aria-hidden="true">{initials(m.name)}</Avatar>
                          <div>
                            <Text fw={600}>
                              {m.name}
                              {m.userId === me.user.id && <Text span c="dimmed" inherit fw={400}> (you)</Text>}
                            </Text>
                            <Text size="sm" c="dimmed">{m.email}</Text>
                          </div>
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          <Badge color={ROLE_COLOR[m.role]}>{ROLE_LABEL[m.role]}</Badge>
                          {!m.emailConfirmed && (
                            <Tooltip label="They can't use Vettora until they open the confirmation link.">
                              <Badge color="yellow">Email not confirmed</Badge>
                            </Tooltip>
                          )}
                        </Group>
                      </Table.Td>
                      {showTwoFactor && (
                        <Table.Td>
                          {m.twoFactor ? (
                            <Badge color="green" leftSection={<Icon name="check" size={12} />}>On</Badge>
                          ) : (
                            <Badge color="yellow">Off</Badge>
                          )}
                        </Table.Td>
                      )}
                      <Table.Td c="dimmed">{joined(m.joinedAt)}</Table.Td>
                      <Table.Td ta="right">
                        {items.length > 0 && <MenuButton variant="icon" icon="more_vert" label={`Actions for ${m.name}`} items={items} align="end" withinPortal />}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Paper>
      </Box>
      {invitations.data && invitations.data.length > 0 && (
        <InvitationsTable
          invitations={invitations.data}
          me={{ id: me.user.id, role: myRole }}
          onCopy={(i) => void copyLink(() => memberInvitationLink(i.id).then((r) => r.link), "Link copied")}
          onResend={(i) => resend.mutate(i)}
          onCancel={(i) =>
            setAsking({
              title: "Cancel invitation",
              text: `Cancel the invitation to ${i.email}? The link stops working.`,
              confirmLabel: "Cancel invitation",
              danger: true,
              onConfirm: () => cancel.mutate(i),
            })
          }
        />
      )}
      {inviting && (
        <InviteDialog organization={workspace?.name} canInviteAdmins={myRole !== "member"} onSent={onSent} onClose={() => setInviting(false)} />
      )}
      {asking && <ConfirmDialog {...asking} onClose={() => setAsking(null)} />}
      {handingOver && (
        <HandOverDialog
          member={handingOver}
          onDone={() => {
            void refresh();
            tell(`${handingOver.name} is now the owner.`);
          }}
          onClose={() => setHandingOver(null)}
        />
      )}
      <Toast message={message} />
    </>
  );
}
