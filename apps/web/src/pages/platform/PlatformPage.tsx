import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionIcon, Alert, Box, Button, Group, Loader, ScrollArea, Table, Text, TextInput, Title, Tooltip } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { useMe } from "../../shell/useMe";
import { ApiError, getPlatformCompanies, getPlatformLastWeek, resetCompanyUsage, setCompanyBlocked, type PlatformCompany } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { StatusBadge } from "../../ui/StatusBadge";
import { FormError } from "../AuthCard";
import { Activity } from "./Activity";
import { CompanyInvites } from "./CompanyInvites";
import { LastWeek } from "./LastWeek";
import { PlatformUnlock } from "./PlatformUnlock";
import { AllUsers } from "./AllUsers";
import { Section } from "./Section";

/** `2026-12` → `December 2026`. */
const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
};
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
/** A UTC calendar day (activity days), shown as that date wherever the browser is. */
const utcDay = (t: number) =>
  new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The Vettora operator's dashboard: last week's new organizations, projects and candidates, the activity log of
 * every user, and every company with its usage this month, with a reset and a block.
 */
export function PlatformPage() {
  const me = useMe();
  if (me.data && !me.data.platformAdmin) return <Navigate to="/app" replace />;
  if (!me.data) return null;
  const state = me.data.platformMfa;
  if (state === "setup" || state === "code") {
    return (
      <>
        <Title order={1} fz={28} mt="xs" mb="xl">Platform</Title>
        <PlatformUnlock state={state} />
      </>
    );
  }
  return <Dashboard />;
}

function Dashboard() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState<string>();

  const companies = useQuery({ queryKey: ["platform-companies"], queryFn: getPlatformCompanies });
  const lastWeek = useQuery({ queryKey: ["platform-last-week"], queryFn: getPlatformLastWeek });
  const reset = useMutation({
    mutationFn: (c: PlatformCompany) => resetCompanyUsage(c.id),
    onSuccess: (_, c) => {
      setActionError(undefined);
      setMessage(`${c.name}'s counts were reset.`);
      void qc.invalidateQueries({ queryKey: ["platform-companies"] });
      void qc.invalidateQueries({ queryKey: ["platform-activity"] });
    },
    onError: (e: Error) => {
      setMessage("");
      setActionError(e.message);
    },
  });
  const [toBlock, setToBlock] = useState<PlatformCompany | null>(null);
  // The dialog animates closed after `toBlock` is cleared; its title and text keep the last company until it is gone.
  const lastToBlock = useRef<PlatformCompany | null>(null);
  if (toBlock) lastToBlock.current = toBlock;
  const blockSubject = toBlock ?? lastToBlock.current;
  const blocking = useMutation({
    mutationFn: ({ c, blocked }: { c: PlatformCompany; blocked: boolean }) => setCompanyBlocked(c.id, blocked),
    onSuccess: (_, { c, blocked }) => {
      setToBlock(null);
      setActionError(undefined);
      setMessage(`${c.name} is ${blocked ? "blocked" : "unblocked"}.`);
      void qc.invalidateQueries({ queryKey: ["platform-companies"] });
      void qc.invalidateQueries({ queryKey: ["platform-activity"] });
    },
    onError: (e: Error) => {
      setToBlock(null);
      setMessage("");
      setActionError(e.message);
    },
  });

  // The code holds for 12 hours: once it lapses, the platform answers 403 and /api/me says to ask again.
  const lapsed = [companies.error, lastWeek.error].some((e) => e instanceof ApiError && e.status === 403);
  useEffect(() => {
    if (lapsed) void qc.invalidateQueries({ queryKey: ["me"] });
  }, [lapsed, qc]);

  const say = (text: string) => {
    setActionError(undefined);
    setMessage(text);
  };
  const fail = (text: string) => {
    setMessage("");
    setActionError(text);
  };
  const all = companies.data ?? [];
  const blockedCount = all.filter((c) => c.blocked && !c.deleted).length;
  const deletedCount = all.filter((c) => c.deleted).length;
  const companySummary =
    companies.data &&
    [`${all.length} ${all.length === 1 ? "company" : "companies"}`, blockedCount && `${blockedCount} blocked`, deletedCount && `${deletedCount} deleted`]
      .filter(Boolean)
      .join(" · ");

  const needle = search.trim().toLowerCase();
  const shown = (companies.data ?? []).filter(
    (c) => !needle || c.name.toLowerCase().includes(needle) || (c.ownerEmail ?? "").toLowerCase().includes(needle),
  );

  return (
    <>
      <Box mt="xs" mb="xl">
        <Title order={1} fz={28}>Platform</Title>
        <Text c="dimmed">What happened on Vettora lately, and every company with its usage this month.</Text>
      </Box>
      <div role="status">
        {message && (
          <Alert color="green" variant="light" role="presentation" mb="md">
            {message}
          </Alert>
        )}
      </div>
      <FormError message={actionError} />
      <FormError message={lastWeek.error?.message} />
      {lastWeek.data && <LastWeek data={lastWeek.data} />}
      <Activity />
      <CompanyInvites onMessage={say} onError={fail} />
      <Section title="Companies" summary={companySummary}>
        <FormError message={companies.error?.message} />
        {companies.isPending ? (
          <Group role="status" gap="sm">
            <Loader size="sm" />
            <Text>Loading…</Text>
          </Group>
        ) : (
          companies.data && (
            <>
              <TextInput
                type="search"
                aria-label="Search companies"
                placeholder="Search by company name or owner email"
                leftSection={<Icon name="search" size={18} />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                maw={480}
                mb="md"
              />
              <ScrollArea type="auto">
                <Table data-testid="companies-table" miw={860}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th scope="col">Company</Table.Th>
                      <Table.Th scope="col">Status</Table.Th>
                      <Table.Th scope="col">Owner</Table.Th>
                      <Table.Th scope="col">Created</Table.Th>
                      <Table.Th scope="col">Candidates</Table.Th>
                      <Table.Th scope="col">Emails</Table.Th>
                      <Table.Th scope="col">Last active</Table.Th>
                      <Table.Th scope="col" ta="right">Actions</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {shown.map((c) => (
                      <Table.Tr key={c.id}>
                        <Table.Td>{c.name}</Table.Td>
                        <Table.Td>
                          {c.deleted ? (
                            <StatusBadge status="deleted" color="gray">Deleted</StatusBadge>
                          ) : c.blocked ? (
                            <StatusBadge status="blocked" color="red">Blocked</StatusBadge>
                          ) : (
                            <StatusBadge status="active" color="green">Active</StatusBadge>
                          )}
                        </Table.Td>
                        <Table.Td style={{ overflowWrap: "anywhere" }}>{c.ownerEmail ?? "—"}</Table.Td>
                        <Table.Td style={{ whiteSpace: "nowrap" }}>{day(c.createdAt)}</Table.Td>
                        <Table.Td style={{ whiteSpace: "nowrap" }}>{c.started} / {c.cap}</Table.Td>
                        <Table.Td style={{ whiteSpace: "nowrap" }}>{c.invitesSent} / {c.inviteLimit}</Table.Td>
                        <Table.Td style={{ whiteSpace: "nowrap" }}>{c.lastActiveAt === null ? "—" : utcDay(c.lastActiveAt)}</Table.Td>
                        <Table.Td>
                          <Group gap={2} justify="flex-end" wrap="nowrap">
                            {c.deleted ? (
                              <Box w={34} aria-hidden="true" />
                            ) : (
                              <Tooltip label="Reset usage">
                                <ActionIcon
                                  variant="light"
                                  color="red"
                                  size="lg"
                                  radius="xl"
                                  aria-label="Reset usage"
                                  disabled={reset.isPending}
                                  onClick={() =>
                                    window.confirm(
                                      `Reset ${c.name}'s counts for ${monthLabel(c.month)}? Candidates started and invitation emails go back to 0.`,
                                    ) && reset.mutate(c)
                                  }
                                >
                                  <Icon name="restart_alt" size={18} />
                                </ActionIcon>
                              </Tooltip>
                            )}
                            {c.deleted ? (
                              <Box w={34} aria-hidden="true" />
                            ) : c.blocked ? (
                              <Tooltip label="Unblock company">
                                <ActionIcon
                                  variant="light"
                                  color="green"
                                  size="lg"
                                  radius="xl"
                                  aria-label="Unblock company"
                                  disabled={blocking.isPending}
                                  onClick={() => blocking.mutate({ c, blocked: false })}
                                >
                                  <Icon name="unlock" size={18} />
                                </ActionIcon>
                              </Tooltip>
                            ) : (
                              <Tooltip label="Block company">
                                <ActionIcon
                                  variant="light"
                                  color="red"
                                  size="lg"
                                  radius="xl"
                                  aria-label="Block company"
                                  disabled={blocking.isPending}
                                  onClick={() => setToBlock(c)}
                                >
                                  <Icon name="lock" size={18} />
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          )
        )}
      </Section>
      <AllUsers onMessage={say} onError={fail} />
      <Dialog open={toBlock !== null} title={`Block ${blockSubject?.name ?? ""}?`} onClose={() => setToBlock(null)}>
        <Text c="dimmed">
          No member of {blockSubject?.name} can use it while it is blocked. Candidates can still take their
          assessments. Nothing is deleted: unblock it to restore access.
        </Text>
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" onClick={() => setToBlock(null)}>
            Cancel
          </Button>
          <Button color="red" loading={blocking.isPending} onClick={() => toBlock && blocking.mutate({ c: toBlock, blocked: true })}>
            Block
          </Button>
        </Group>
      </Dialog>
    </>
  );
}
