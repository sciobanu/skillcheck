import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionIcon, Alert, Avatar, Badge, Box, Button, Group, Loader, ScrollArea, Table, Text, TextInput, ThemeIcon, Tooltip } from "@mantine/core";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { deleteUser, getPlatformUsers, resetUserTwoFactor, setUserBlocked, type PlatformUser, type PlatformUserStatus } from "../../api";
import { useMe } from "../../shell/useMe";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { Pager } from "../../ui/Pager";
import { FormError } from "../AuthCard";
import { initials, when } from "./Activity";
import { Section } from "./Section";

const STATUS: Record<PlatformUserStatus, [label: string, color: string]> = {
  active: ["Active", "green"],
  unverified: ["Email not verified", "yellow"],
  blocked: ["Blocked", "red"],
};
const ROLE = { owner: "Owner", admin: "Admin", member: "Member" } as const;
/** Company badges carry long names: they wrap onto more lines instead of cutting the text off with an ellipsis. */
const WRAP = { root: { height: "auto", whiteSpace: "normal" }, label: { whiteSpace: "normal" } } as const;
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

function LeadIcon({ name }: { name: "lock" | "trash" }) {
  return (
    <ThemeIcon variant="light" color="red" size={44} radius="xl" mb="sm">
      <Icon name={name} size={22} />
    </ThemeIcon>
  );
}

/** Everyone with an account, across all companies: search, a status filter, pages, and block, unblock or delete. */
export function AllUsers({ onMessage, onError }: { onMessage: (text: string) => void; onError: (text: string) => void }) {
  const qc = useQueryClient();
  const me = useMe();
  const [status, setStatus] = useState<PlatformUserStatus | null>(null);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [toBlock, setToBlock] = useState<PlatformUser | null>(null);
  const [toDelete, setToDelete] = useState<PlatformUser | null>(null);
  const [toReset, setToReset] = useState<PlatformUser | null>(null);
  // The dialogs animate closed after the state is cleared; their title and text keep the last person until they are gone.
  const lastBlock = useRef<PlatformUser | null>(null);
  const lastReset = useRef<PlatformUser | null>(null);
  if (toBlock) lastBlock.current = toBlock;
  if (toReset) lastReset.current = toReset;
  const blockSubject = toBlock ?? lastBlock.current;
  const resetSubject = toReset ?? lastReset.current;
  // The search runs once typing pauses.
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  const users = useQuery({
    queryKey: ["platform-users", page, status, q],
    queryFn: () => getPlatformUsers(page, status, q),
    placeholderData: keepPreviousData,
  });
  const data = users.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const from = data ? (data.page - 1) * data.pageSize : 0;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["platform-users"] });
    void qc.invalidateQueries({ queryKey: ["platform-activity"] });
  };

  const blocking = useMutation({
    mutationFn: ({ u, blocked }: { u: PlatformUser; blocked: boolean }) => setUserBlocked(u.id, blocked),
    onSuccess: (_, { u, blocked }) => {
      setToBlock(null);
      onMessage(`${u.name} is ${blocked ? "blocked" : "unblocked"}.`);
      refresh();
    },
    onError: (e: Error) => {
      setToBlock(null);
      onError(e.message);
    },
  });

  const resetting = useMutation({
    mutationFn: (u: PlatformUser) => resetUserTwoFactor(u.id),
    onSuccess: (_, u) => {
      setToReset(null);
      onMessage(`${u.name}'s two-step verification is reset.`);
      refresh();
    },
    onError: (e: Error) => {
      setToReset(null);
      onError(e.message);
    },
  });

  const counts = data?.counts;
  const summary =
    counts &&
    [`${counts.all} ${counts.all === 1 ? "user" : "users"}`, counts.unverified && `${counts.unverified} email not verified`, counts.blocked && `${counts.blocked} blocked`]
      .filter(Boolean)
      .join(" · ");

  const chip = (value: PlatformUserStatus | null, label: string, n: number | undefined) => (
    <Button
      key={label}
      size="xs"
      radius="xl"
      variant={status === value ? "light" : "default"}
      aria-pressed={status === value}
      onClick={() => {
        setStatus(value);
        setPage(1);
      }}
    >
      {label}
      {n !== undefined && ` ${n}`}
    </Button>
  );

  return (
    <Section title="All users" summary={summary}>
      <Group gap="sm" mb="md">
        <TextInput
          type="search"
          aria-label="Search users"
          placeholder="Search by name, email or company"
          leftSection={<Icon name="search" size={18} />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          flex="1 1 320px"
          maw={480}
        />
        <Group gap="xs" role="group" aria-label="User status">
          {chip(null, "All", counts?.all)}
          {chip("active", "Active", counts?.active)}
          {chip("unverified", "Email not verified", counts?.unverified)}
          {chip("blocked", "Blocked", counts?.blocked)}
        </Group>
      </Group>
      <FormError message={users.error?.message} />
      {users.isPending ? (
        <Group role="status" gap="sm">
          <Loader size="sm" />
          <Text>Loading…</Text>
        </Group>
      ) : (
        data && (
          <>
            <ScrollArea type="auto">
              <Table aria-label="All users" miw={900}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th scope="col">User</Table.Th>
                    <Table.Th scope="col">Companies</Table.Th>
                    <Table.Th scope="col">Status</Table.Th>
                    <Table.Th scope="col">Signed up</Table.Th>
                    <Table.Th scope="col">Last active</Table.Th>
                    <Table.Th scope="col" ta="right">Actions</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.rows.map((u) => {
                    const self = u.id === me.data?.user.id;
                    return (
                      <Table.Tr key={u.id}>
                        <Table.Td style={{ overflowWrap: "anywhere" }}>
                          <Group gap="sm" wrap="nowrap">
                            <Avatar size={32} radius="xl" color={u.platformAdmin ? "grape" : u.status === "blocked" ? "red" : undefined} aria-hidden="true">
                              {initials(u.name || u.email)}
                            </Avatar>
                            <Box>
                              <Text fw={600}>{u.name}</Text>
                              <Text size="sm" c="dimmed">{u.email}</Text>
                            </Box>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={6}>
                            {u.companies.map((c) => (
                              <Badge key={c.id} color="gray" variant="light" styles={WRAP}>
                                {c.name} · {ROLE[c.role]}
                              </Badge>
                            ))}
                            {u.companies.length === 0 && <Text c="dimmed">—</Text>}
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          {u.platformAdmin ? (
                            <Badge color="vettora">Platform admin</Badge>
                          ) : (
                            <Badge color={STATUS[u.status][1]}>{STATUS[u.status][0]}</Badge>
                          )}
                        </Table.Td>
                        <Table.Td c="dimmed" style={{ whiteSpace: "nowrap" }}>{day(u.createdAt)}</Table.Td>
                        <Table.Td c="dimmed" style={{ whiteSpace: "nowrap" }}>{u.lastSeenAt === null ? "—" : when(u.lastSeenAt)}</Table.Td>
                        <Table.Td>
                          {self || u.platformAdmin ? (
                            <Text size="sm" c="dimmed" ta="right">{self ? "No actions on yourself" : "—"}</Text>
                          ) : (
                            <Group gap={2} justify="flex-end" wrap="nowrap">
                              {u.status === "blocked" ? (
                                <Tooltip label="Unblock user">
                                  <ActionIcon
                                    variant="subtle"
                                    color="green"
                                    size="lg"
                                    radius="xl"
                                    aria-label="Unblock user"
                                    disabled={blocking.isPending}
                                    onClick={() => blocking.mutate({ u, blocked: false })}
                                  >
                                    <Icon name="unlock" size={18} />
                                  </ActionIcon>
                                </Tooltip>
                              ) : (
                                <Tooltip label="Block user">
                                  <ActionIcon variant="subtle" color="red" size="lg" radius="xl" aria-label="Block user" disabled={blocking.isPending} onClick={() => setToBlock(u)}>
                                    <Icon name="lock" size={18} />
                                  </ActionIcon>
                                </Tooltip>
                              )}
                              {u.twoFactor && (
                                <Tooltip label="Reset 2FA">
                                  <ActionIcon variant="subtle" color="gray" size="lg" radius="xl" aria-label="Reset 2FA" onClick={() => setToReset(u)}>
                                    <Icon name="shield" size={18} />
                                  </ActionIcon>
                                </Tooltip>
                              )}
                              <Tooltip label="Delete user">
                                <ActionIcon variant="subtle" color="red" size="lg" radius="xl" aria-label="Delete user" onClick={() => setToDelete(u)}>
                                  <Icon name="trash" size={18} />
                                </ActionIcon>
                              </Tooltip>
                            </Group>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                  {data.rows.length === 0 && (
                    <Table.Tr>
                      <Table.Td colSpan={6}>
                        <Text c="dimmed" ta="center" py="md">No user matches.</Text>
                      </Table.Td>
                    </Table.Tr>
                  )}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            <Pager
              label="Pages of users"
              page={page}
              pages={pages}
              onPage={setPage}
              summary={data.total === 0 ? "0 of 0" : `${from + 1}–${from + data.rows.length} of ${data.total}`}
            />
          </>
        )
      )}
      <Dialog open={toBlock !== null} title={`Block ${blockSubject?.name ?? ""}?`} size={512} onClose={() => setToBlock(null)} lead={<LeadIcon name="lock" />}>
        <Text c="dimmed">
          {blockSubject?.name} is signed out everywhere and can't sign in while blocked. Their companies keep running and the
          other members are not affected. Unblock them to restore access.
        </Text>
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" data-autofocus onClick={() => setToBlock(null)}>
            Cancel
          </Button>
          <Button color="red" loading={blocking.isPending} onClick={() => toBlock && blocking.mutate({ u: toBlock, blocked: true })}>
            Block
          </Button>
        </Group>
      </Dialog>
      <Dialog open={toReset !== null} title={`Reset ${resetSubject?.name ?? ""}'s 2FA?`} size={512} onClose={() => setToReset(null)}>
        <Text c="dimmed">
          Only for someone who lost both their phone and their backup codes, after you checked by email ({resetSubject?.email}) that it's
          them. Their two-step verification is turned off; an organization that requires it asks them to set it up again.
        </Text>
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" data-autofocus onClick={() => setToReset(null)}>
            Cancel
          </Button>
          <Button loading={resetting.isPending} onClick={() => toReset && resetting.mutate(toReset)}>
            Reset 2FA
          </Button>
        </Group>
      </Dialog>
      {toDelete && (
        <DeleteUserDialog
          user={toDelete}
          onClose={() => setToDelete(null)}
          onDeleted={(text) => {
            setToDelete(null);
            onMessage(text);
            refresh();
            void qc.invalidateQueries({ queryKey: ["platform-companies"] });
          }}
        />
      )}
    </Section>
  );
}

function DeleteUserDialog({ user, onClose, onDeleted }: { user: PlatformUser; onClose: () => void; onDeleted: (text: string) => void }) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  // An owner of a company with other members must hand it over first (the server checks again).
  const handOver = user.companies.filter((c) => c.role === "owner" && c.members > 1);
  const alone = user.companies.filter((c) => c.members === 1);
  const shared = user.companies.filter((c) => c.members > 1);
  const send = useMutation({
    mutationFn: () => deleteUser(user.id, typed),
    onSuccess: (r) =>
      onDeleted(
        r.companiesDeleted.length
          ? `${user.name}'s account is deleted, with ${r.companiesDeleted.join(", ")}.`
          : `${user.name}'s account is deleted.`,
      ),
    onError: (e: Error) => setError(e.message),
  });
  const matches = typed.trim().toLowerCase() === user.email.toLowerCase();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!matches) return setError("Type the person's email to confirm.");
    setError(undefined);
    send.mutate();
  };
  return (
    <Dialog open title={`Delete ${user.name}?`} size={512} onClose={onClose} lead={<LeadIcon name="trash" />}>
      <form onSubmit={submit} noValidate>
        {handOver.length > 0 ? (
          <Alert color="red" variant="light" role="alert" icon={<Icon name="warning" size={18} />}>
            {user.name} is the owner of {handOver.map((c) => c.name).join(", ")}, which has other members. Make another
            member the owner first.
          </Alert>
        ) : (
          <>
            <Text>
              This deletes the account of <b>{user.email}</b>
              {user.companies.length > 0 ? " and removes them from:" : "."}
            </Text>
            {user.companies.length > 0 && (
              <Group gap={6} my="sm">
                {user.companies.map((c) => (
                  <Badge key={c.id} color="gray" variant="light" styles={WRAP} leftSection={<Icon name="building" size={12} />}>
                    {c.name} ({ROLE[c.role]}){c.members === 1 && <b> — deleted with them, as its only member</b>}
                  </Badge>
                ))}
              </Group>
            )}
            <Alert color="red" variant="light" role="note" icon={<Icon name="warning" size={18} />} mb="md">
              {alone.length > 0 && (
                <>{alone.map((c) => c.name).join(", ")} {alone.length === 1 ? "is" : "are"} deleted with all {alone.length === 1 ? "its" : "their"} candidates and results. </>
              )}
              {shared.length > 0 && (
                <>In {alone.length > 0 ? "the other companies" : shared.length === 1 ? "the company" : "their companies"}, candidates, results and decisions stay; decisions they made show "Deleted user". </>
              )}
              This can't be undone.
            </Alert>
            <TextInput
              label="Type the email to confirm"
              data-autofocus
              value={typed}
              maxLength={254}
              autoComplete="off"
              mb="md"
              onChange={(e) => setTyped(e.target.value)}
            />
            <FormError message={error} />
          </>
        )}
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" type="button" {...(handOver.length > 0 ? { "data-autofocus": true } : {})} onClick={onClose}>
            Cancel
          </Button>
          {handOver.length === 0 && (
            <Button color="red" type="submit" leftSection={<Icon name="trash" size={18} />} loading={send.isPending} disabled={!matches}>
              Delete user
            </Button>
          )}
        </Group>
      </form>
    </Dialog>
  );
}
