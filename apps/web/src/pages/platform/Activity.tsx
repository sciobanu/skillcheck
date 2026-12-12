import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getPlatformActivity, PLATFORM_EVENT_TYPES, type Decision, type PlatformEvent, type PlatformEventType } from "../../api";
import { Avatar, Badge, Box, Button, Group, Loader, ScrollArea, Table, Text, TextInput } from "@mantine/core";
import { Icon } from "../../ui/Icon";
import { Pager } from "../../ui/Pager";
import { FormError } from "../AuthCard";
import { DECISION_LABEL } from "../evaluations/labels";
import { Section } from "./Section";

const TYPE_LABEL: Record<PlatformEventType, string> = {
  account: "Account",
  member: "Members",
  project: "Project",
  candidate: "Candidates",
  evaluation: "Evaluation",
  referral: "Referrals",
  platform: "Platform",
};
const TYPE_COLOR: Record<PlatformEventType, string> = {
  account: "gray",
  member: "yellow",
  project: "vettora",
  candidate: "teal",
  evaluation: "green",
  referral: "vettora",
  platform: "red",
};
const STATUS_VERB: Record<string, string> = {
  activate: "Activated",
  suspend: "Suspended",
  resume: "Resumed",
  archive: "Archived",
  reactivate: "Reactivated",
  delete: "Deleted",
  restore: "Restored",
};

/** What the person did, as a sentence. Project names are shown; candidates never are. */
export function describe(e: PlatformEvent): React.ReactNode {
  const project = e.projectName ? <b>{e.projectName}</b> : "a project";
  // "Created project Night Nurse", or "Created a project" when the name is unknown.
  const named = e.projectName ? <>project <b>{e.projectName}</b></> : "a project";
  switch (e.kind) {
    case "account.signed_up":
      return e.detail === "invited" ? "Signed up through an invitation and created the company" : "Signed up and created the company";
    case "account.verified":
      return "Verified their email";
    case "account.signed_in":
      return "Signed in";
    case "account.password_reset":
      return "Reset their password";
    case "account.2fa_on":
      return "Turned on two-step verification";
    case "account.2fa_off":
      return "Turned off two-step verification";
    case "member.invited":
      return `Invited a new ${e.detail === "admin" ? "Admin" : "Member"}`;
    case "member.joined":
      return "Joined the company";
    case "member.removed":
      return "Removed a member";
    case "member.left":
      return "Left the company";
    case "member.2fa_required":
      return e.detail === "off" ? "Stopped requiring two-step verification" : "Required two-step verification";
    case "project.created":
      return <>Created {named}</>;
    case "project.assessment_uploaded":
      return <>Uploaded an assessment to {project}</>;
    case "project.status":
      return <>{STATUS_VERB[e.detail ?? ""] ?? "Changed"} {named}</>;
    case "candidate.added":
      return "Added a candidate";
    case "candidate.invited":
      return <>Invited a candidate to {project}</>;
    case "evaluation.decided":
      return <>Marked a candidate in {project} as {DECISION_LABEL[e.detail as Decision] ?? e.detail}</>;
    case "platform.blocked":
      return "Blocked the company";
    case "platform.unblocked":
      return "Unblocked the company";
    case "platform.usage_reset":
      return "Reset the company's usage";
    case "platform.user_blocked":
      return "Blocked a user";
    case "platform.user_unblocked":
      return "Unblocked a user";
    case "platform.user_deleted":
      return "Deleted a user";
    case "platform.user_2fa_reset":
      return "Reset a user's two-step verification";
    case "platform.company_invited":
      return <>Invited <b>{e.detail ?? "a company"}</b> to create an organization</>;
    case "referral.invited":
      return "Invited another company to Vettora";
    case "referral.joined":
      return <><b>{e.detail ?? "A company"}</b> joined through their referral</>;
    default:
      return e.kind;
  }
}

export const when = (t: number) =>
  new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

/** Everything people did across all companies, newest first, with a type filter, a search and pages. */
export function Activity() {
  const [type, setType] = useState<PlatformEventType | null>(null);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  // The search runs once typing pauses.
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  const activity = useQuery({
    queryKey: ["platform-activity", page, type, q],
    queryFn: () => getPlatformActivity(page, type, q),
    placeholderData: keepPreviousData,
  });
  const data = activity.data;
  // The header's summary: the whole log, whatever the filter (the same request as the unfiltered first page).
  const overview = useQuery({ queryKey: ["platform-activity", 1, null, ""], queryFn: () => getPlatformActivity(1, null, "") });
  const latest = overview.data?.rows[0];
  const summary = overview.data && (
    <>
      {overview.data.total} {overview.data.total === 1 ? "event" : "events"}
      {latest && <> · latest {when(latest.at)}</>}
    </>
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const from = data ? (data.page - 1) * data.pageSize : 0;

  const chip = (value: PlatformEventType | null, label: string) => (
    <Button
      key={label}
      size="xs"
      radius="xl"
      variant={type === value ? "light" : "default"}
      aria-pressed={type === value}
      onClick={() => {
        setType(value);
        setPage(1);
      }}
    >
      {label}
    </Button>
  );

  return (
    <Section title="Activity" summary={summary}>
      <Group gap="sm" mb="md">
        <TextInput
          type="search"
          aria-label="Search activity"
          placeholder="Search by person, email or company"
          leftSection={<Icon name="search" size={18} />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          flex="1 1 320px"
          maw={480}
        />
        <Group gap="xs" role="group" aria-label="Activity type">
          {chip(null, "All")}
          {PLATFORM_EVENT_TYPES.map((t) => chip(t, TYPE_LABEL[t]))}
        </Group>
      </Group>
      <FormError message={activity.error?.message} />
      {activity.isPending ? (
        <Group role="status" gap="sm">
          <Loader size="sm" />
          <Text>Loading…</Text>
        </Group>
      ) : (
        data && (
          <>
            <ScrollArea type="auto">
              <Table miw={860}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th scope="col">When</Table.Th>
                    <Table.Th scope="col">Person</Table.Th>
                    <Table.Th scope="col">Company</Table.Th>
                    <Table.Th scope="col">Type</Table.Th>
                    <Table.Th scope="col">Activity</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.rows.map((e) => {
                    const t = e.kind.split(".")[0] as PlatformEventType;
                    return (
                      <Table.Tr key={e.id}>
                        <Table.Td c="dimmed" style={{ whiteSpace: "nowrap" }}>{when(e.at)}</Table.Td>
                        <Table.Td>
                          {e.userEmail ? (
                            <Group gap="sm" wrap="nowrap">
                              <Avatar size={32} radius="xl" aria-hidden="true">{initials(e.userName ?? e.userEmail)}</Avatar>
                              <Box>
                                <Text fw={600}>{e.userName}</Text>
                                <Text size="sm" c="dimmed">{e.userEmail}</Text>
                              </Box>
                            </Group>
                          ) : (
                            <Text c="dimmed">—</Text>
                          )}
                        </Table.Td>
                        <Table.Td>{e.companyName ?? <Text span c="dimmed">—</Text>}</Table.Td>
                        <Table.Td>
                          <Badge color={TYPE_COLOR[t] ?? "gray"}>{TYPE_LABEL[t] ?? t}</Badge>
                        </Table.Td>
                        <Table.Td>{describe(e)}</Table.Td>
                      </Table.Tr>
                    );
                  })}
                  {data.rows.length === 0 && (
                    <Table.Tr>
                      <Table.Td colSpan={5}>
                        <Text c="dimmed" ta="center" py="md">No activity matches.</Text>
                      </Table.Td>
                    </Table.Tr>
                  )}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            <Pager
              label="Pages of activity"
              page={page}
              pages={pages}
              onPage={setPage}
              summary={data.total === 0 ? "0 of 0" : `${from + 1}–${from + data.rows.length} of ${data.total}`}
            />
          </>
        )
      )}
    </Section>
  );
}
