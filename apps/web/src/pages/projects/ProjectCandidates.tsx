import { ActionIcon, Avatar, Badge, Box, Button, CloseButton, Group, Paper, ScrollArea, Table, Text, TextInput, Title, Tooltip, type MantineColor } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  allowRetake,
  cancelInvitation,
  getCandidates,
  getEvaluations,
  getInvitationLink,
  resendInvitation,
  startInvitation,
  type CandidateView,
  type InvitationView,
} from "../../api";
import { useMe } from "../../shell/useMe";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { writeClipboardText } from "../../ui/clipboard";
import { EmptyState } from "../../ui/EmptyState";
import { Icon } from "../../ui/Icon";
import { initials, MenuButton, type MenuItem } from "../../ui/MenuButton";
import { StateError, StateLoading } from "../../ui/StateCard";
import { StatusBadge } from "../../ui/StatusBadge";
import { Toast, type ToastMessage } from "../../ui/Toast";
import { csvCell, csvValue, downloadCsv, today } from "../evaluations/csv";
import { DECISION_LABEL } from "../evaluations/labels";
import { dm, dmy } from "../members/dates";
import { slug } from "./download";
import { calendarEvents, type CalendarEventKind } from "./calendarEvents";
import { CandidatesCalendar } from "./CandidatesCalendar";
import { ChangeStartDialog } from "./ChangeStartDialog";
import { InviteToProjectDialog } from "./InviteToProjectDialog";

/** Where a candidate is in this project. A cancelled invitation is deleted, so it has no status of its own. */
export type ProjectCandidateStatus = "not_started" | "scheduled" | "waiting" | "in_progress" | "submitted" | "expired";

export const PROJECT_STATUS_LABEL: Record<ProjectCandidateStatus, string> = {
  not_started: "Not started",
  scheduled: "Scheduled",
  waiting: "Waiting for start",
  in_progress: "In progress",
  submitted: "Submitted",
  expired: "Expired",
};
/** The filter's chips: "Waiting for start" also holds the scheduled ones. */
const ORDER: ProjectCandidateStatus[] = ["not_started", "waiting", "in_progress", "submitted", "expired"];
const PILL: Record<ProjectCandidateStatus, MantineColor> = {
  not_started: "gray",
  scheduled: "yellow",
  waiting: "yellow",
  in_progress: "blue",
  submitted: "grape",
  expired: "red",
};
/** Not open yet: a set time ahead, or a manual start nobody has pressed. */
export const unopened = (s: ProjectCandidateStatus) => s === "scheduled" || s === "waiting";
const inFilter = (s: ProjectCandidateStatus, f: ProjectCandidateStatus) => (f === "waiting" ? unopened(s) : s === f);
/** "15 Dec, 09:00" in the user's own time. */
export const openingText = (t: number) =>
  new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export const projectStatus = (i: InvitationView): ProjectCandidateStatus =>
  i.state === "invited" || i.state === "not_sent" ? "not_started" : i.state;

export type ProjectCandidateRow = { candidate: CandidateView; invitation: InvitationView; status: ProjectCandidateStatus };

const day = (t: number) => dmy(new Date(t));

/** How the line under the filters names a day's events: "2 invited, 1 submitted". */
const DAY_WORDS: [CalendarEventKind, (n: number) => string][] = [
  ["invited", (n) => `${n} invited`],
  ["opens", (n) => `${n} opening`],
  ["submitted", (n) => `${n} submitted`],
  ["expires", (n) => `${n} link ${n === 1 ? "expiry" : "expiries"}`],
];

/** The link column: when the link stops working, or what the candidate did with it. */
const linkText = (r: ProjectCandidateRow): string =>
  r.status === "in_progress"
    ? "Started"
    : r.status === "submitted"
      ? r.invitation.submittedAt
        ? `Submitted ${day(r.invitation.submittedAt)}`
        : "Submitted"
      : r.status === "expired"
        ? `Expired ${day(r.invitation.expiresAt)}`
        : `Expires ${day(r.invitation.expiresAt)}`;

const statusText = (r: ProjectCandidateRow): string => {
  const { score, decision, opensAt } = r.invitation;
  if (r.status === "scheduled" && opensAt) return `${PROJECT_STATUS_LABEL.scheduled} · ${openingText(opensAt)}`;
  if (r.status !== "submitted") return PROJECT_STATUS_LABEL[r.status];
  return [PROJECT_STATUS_LABEL.submitted, score ? `${score.total}/${score.max}` : "", decision ? DECISION_LABEL[decision] : ""]
    .filter(Boolean)
    .join(" · ");
};

export function projectCandidatesCsv(rows: ProjectCandidateRow[]): string {
  const head = ["Name", "Email", "Status", "Invited", "Link", "Extra time"].join(",");
  const lines = rows.map((r) =>
    [
      csvCell(r.candidate.name),
      csvCell(r.candidate.email),
      csvValue(statusText(r)),
      csvValue(r.invitation.sentAt ? day(r.invitation.sentAt) : "Not sent"),
      csvValue(linkText(r)),
      csvValue(r.candidate.extraTime ? `+${r.candidate.extraTime}%` : ""),
    ].join(","),
  );
  return [head, ...lines].join("\r\n") + "\r\n";
}

/** The project page's Candidates tab: everyone invited to this project, whether or not they have started. */
export function ProjectCandidates({ projectId, projectName, canInvite }: { projectId: string; projectName: string; canInvite: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const workspaceId = useMe().data?.currentWorkspaceId;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ProjectCandidateStatus | "">("");
  /** A day picked on the calendar (yyyy-mm-dd): the list shows only the candidates with an event that day. */
  const [picked, setPicked] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [asking, setAsking] = useState<{ title: string; text: string; confirmLabel: string; danger?: boolean; go?: boolean; onConfirm: () => void } | null>(null);
  const [changing, setChanging] = useState<ProjectCandidateRow | null>(null);
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const [actionError, setActionError] = useState<string>();

  const candidates = useQuery({ queryKey: ["candidates", workspaceId], queryFn: getCandidates });
  // The evaluations name each invitation's latest submitted attempt, which "Open evaluation" links to.
  const evaluations = useQuery({ queryKey: ["evaluations", projectId], queryFn: () => getEvaluations(projectId) });
  const attemptOf = new Map((evaluations.data?.rows ?? []).map((r) => [r.invitationId, r.attemptId]));

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["candidates"] });
    void qc.invalidateQueries({ queryKey: ["evaluations", projectId] });
  };
  const done = (text: string) => {
    setActionError(undefined);
    setMessage({ text, at: Date.now() });
  };
  const failed = (e: Error) => {
    setMessage(null);
    setActionError(e.message);
  };

  // The clipboard write starts in the click itself (Safari allows it only inside the user's gesture).
  const copy = useMutation({ mutationFn: (writing: Promise<void>) => writing, onSuccess: () => done("Invitation link copied"), onError: failed });
  const resend = useMutation({
    mutationFn: (r: ProjectCandidateRow) => resendInvitation(r.invitation.id),
    onSuccess: (_, r) => {
      done(`Email sent to ${r.candidate.email}.`);
      refresh();
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (r: ProjectCandidateRow) => cancelInvitation(r.invitation.id),
    onSuccess: (_, r) => {
      done(`${r.candidate.name} removed from ${projectName}.`);
      refresh();
    },
    onError: failed,
  });
  const retake = useMutation({
    mutationFn: (r: ProjectCandidateRow) => allowRetake(r.invitation.id),
    onSuccess: (_, r) => {
      done(`${r.candidate.name} can take ${projectName} again.`);
      refresh();
      void qc.invalidateQueries({ queryKey: ["usage"] });
    },
    onError: failed,
  });
  const start = useMutation({
    mutationFn: (r: ProjectCandidateRow) => startInvitation(r.invitation.id),
    onSuccess: (_, r) => {
      done(`Started. ${firstName(r.candidate.name)} can begin now.`);
      refresh();
    },
    onError: failed,
  });
  const busy = copy.isPending || resend.isPending || remove.isPending || retake.isPending || start.isPending;

  const askStart = (r: ProjectCandidateRow) => {
    const first = firstName(r.candidate.name);
    setAsking({
      title: "Start the assessment",
      text:
        `Start the assessment for ${r.candidate.name}? ${first} can begin as soon as they refresh their page. ` +
        `Vettora doesn't send an email: tell ${first} yourself that the assessment has started. ` +
        `The link expires on ${day(r.invitation.expiresAt)}, as set in the invite.`,
      confirmLabel: "Start",
      go: true,
      onConfirm: () => start.mutate(r),
    });
  };

  const all: ProjectCandidateRow[] = (candidates.data ?? []).flatMap((c) =>
    c.invitations.filter((i) => i.projectId === projectId).map((i) => ({ candidate: c, invitation: i, status: projectStatus(i) })),
  );
  const events = calendarEvents(
    all.map((r) => ({ name: r.candidate.name, invitation: r.invitation })),
    Date.now(),
  );
  const dayEvents = picked ? events.filter((e) => e.day === picked) : [];
  const dayIds = new Set(dayEvents.map((e) => e.invitationId));
  // The day, the search and the status chip combine; the chips count within the day.
  const inDay = picked ? all.filter((r) => dayIds.has(r.invitation.id)) : all;
  const dayText = picked ? dm(new Date(`${picked}T00:00`)) : "";
  const dayLine = DAY_WORDS.map(([kind, words]) => [dayEvents.filter((e) => e.kind === kind).length, words] as const)
    .filter(([n]) => n > 0)
    .map(([n, words]) => words(n))
    .join(", ");
  const needle = search.trim().toLowerCase();
  const shown = inDay.filter(
    (r) =>
      (!needle || r.candidate.name.toLowerCase().includes(needle) || r.candidate.email.toLowerCase().includes(needle)) &&
      (!filter || inFilter(r.status, filter)),
  );
  const invitedIds = new Set(all.map((r) => r.candidate.id));

  const rowItems = (r: ProjectCandidateRow): MenuItem[] => {
    const attemptId = attemptOf.get(r.invitation.id);
    return [
      ...(unopened(r.status)
        ? [{ label: "Change when they can start", icon: "calendar" as const, disabled: busy, onSelect: () => setChanging(r) }]
        : []),
      ...(r.status === "submitted" && r.invitation.retakesLeft === 0
        ? [
            {
              label: "Allow a retake",
              icon: "restart_alt" as const,
              disabled: busy,
              onSelect: () =>
                setAsking({
                  title: "Allow retake",
                  text: `Allow ${r.candidate.name} to take ${projectName} again? The earlier attempt is kept and the new one counts as a candidate this month.`,
                  confirmLabel: "Allow retake",
                  onConfirm: () => retake.mutate(r),
                }),
            },
          ]
        : []),
      ...(attemptId
        ? [{ label: "Open evaluation", icon: "visibility" as const, onSelect: () => navigate(`/app/evaluations/${encodeURIComponent(attemptId)}`) }]
        : []),
      { separator: true },
      {
        label: "Remove from project",
        icon: "trash",
        danger: true,
        disabled: busy,
        onSelect: () =>
          setAsking({
            title: "Remove from project",
            text: `Remove ${r.candidate.name} from ${projectName}? The invitation is cancelled and the link stops working. The candidate stays in your candidate list.`,
            confirmLabel: "Remove",
            danger: true,
            onConfirm: () => remove.mutate(r),
          }),
      },
    ];
  };

  const live = (r: ProjectCandidateRow) => r.status === "not_started" || r.status === "in_progress" || unopened(r.status);

  return (
    <>
      <Group justify="space-between" align="flex-start" mt="xs" mb="md">
        <div>
          <Title order={2}>Candidates</Title>
          <Text c="dimmed">Everyone invited to this project, whether or not they have started.</Text>
        </div>
        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<Icon name="download" />}
            disabled={shown.length === 0}
            onClick={() => downloadCsv(projectCandidatesCsv(shown), `${slug(projectName) || "project"}-candidates-${today()}.csv`)}
          >
            Download CSV
          </Button>
          {canInvite && (
            <Button leftSection={<Icon name="user_plus" />} onClick={() => setInviting(true)}>
              Invite candidates
            </Button>
          )}
        </Group>
      </Group>
      {all.length > 0 && <CandidatesCalendar events={events} day={picked} onDay={setPicked} />}
      <Group gap="sm" mb="md">
        <TextInput
          type="search"
          aria-label="Search this project's candidates"
          placeholder="Search by name or email"
          leftSection={<Icon name="search" size={18} />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {picked && (
          <Badge
            size="lg"
            variant="light"
            rightSection={<CloseButton size="xs" variant="transparent" aria-label={`Remove the day filter ${dayText}`} onClick={() => setPicked(null)} />}
          >
            {dayText}
          </Badge>
        )}
        <Group gap="xs" role="group" aria-label="Status">
          <Button size="xs" variant={filter ? "default" : "light"} aria-pressed={!filter} onClick={() => setFilter("")}>
            All {inDay.length}
          </Button>
          {ORDER.map((s) => (
            <Button
              key={s}
              size="xs"
              variant={filter === s ? "light" : "default"}
              aria-pressed={filter === s}
              onClick={() => setFilter(filter === s ? "" : s)}
            >
              {PROJECT_STATUS_LABEL[s]} {inDay.filter((r) => inFilter(r.status, s)).length}
            </Button>
          ))}
        </Group>
      </Group>
      {picked && (
        <Text size="sm" c="dimmed" mt={-8} mb="md">
          {`${inDay.length} ${inDay.length === 1 ? "candidate" : "candidates"} with something on ${dayText}: ${dayLine}.`}
        </Text>
      )}
      <Toast message={message} />
      {actionError && <Box mb="md"><StateError message={actionError} /></Box>}
      {candidates.isError && <Box mb="md"><StateError message={candidates.error.message} /></Box>}
      {candidates.isPending ? (
        <StateLoading text="Loading…" />
      ) : all.length === 0 ? (
        !candidates.isError && <EmptyState icon={<Icon name="group" />} title="No one is invited to this project yet." />
      ) : (
        <Paper style={{ overflow: "hidden" }}>
          <ScrollArea type="auto">
            <Table highlightOnHover={false} miw={900} aria-label={`Candidates in ${projectName}`}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Candidate</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th>Invited</Table.Th>
                  <Table.Th>Link</Table.Th>
                  <Table.Th>Extra time</Table.Th>
                  <Table.Th ta="right">Actions</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {shown.map((r) => (
                  <Table.Tr key={r.invitation.id}>
                    <Table.Td>
                      <Group gap="sm" wrap="nowrap">
                        <Avatar size="md" aria-hidden>{initials(r.candidate.name)}</Avatar>
                        <div>
                          <Text fw={500}>{r.candidate.name}</Text>
                          <Text size="xs" c="dimmed">{r.candidate.email}</Text>
                        </div>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <StatusBadge
                        status={r.status}
                        color={PILL[r.status]}
                        icon={unopened(r.status) ? <Icon name={r.status === "scheduled" ? "calendar" : "pause_circle"} size={14} /> : undefined}
                      >
                        {statusText(r)}
                      </StatusBadge>
                    </Table.Td>
                    <Table.Td>{r.invitation.sentAt ? day(r.invitation.sentAt) : <Badge color="yellow">Not sent</Badge>}</Table.Td>
                    <Table.Td c="dimmed">{linkText(r)}</Table.Td>
                    <Table.Td>{r.candidate.extraTime ? `+${r.candidate.extraTime}%` : <Text span c="dimmed">—</Text>}</Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap" justify="flex-end">
                        {unopened(r.status) && (
                          <Button
                            size="xs"
                            color="green"
                            aria-label={`Start the assessment for ${r.candidate.name}`}
                            disabled={busy}
                            onClick={() => askStart(r)}
                          >
                            {r.status === "scheduled" ? "Start now" : "Start"}
                          </Button>
                        )}
                        {live(r) && (
                          <Tooltip label="Copy invitation link">
                            <ActionIcon
                              variant="subtle"
                              size="lg"
                              radius="xl"
                              aria-label={`Copy invitation link for ${r.candidate.name}`}
                              disabled={busy}
                              onClick={() => copy.mutate(writeClipboardText(() => getInvitationLink(r.invitation.id).then((l) => l.url)))}
                            >
                              <Icon name="link" />
                            </ActionIcon>
                          </Tooltip>
                        )}
                        {r.status !== "submitted" && (
                          <Tooltip label="Resend invitation">
                            <ActionIcon
                              variant="subtle"
                              size="lg"
                              radius="xl"
                              aria-label={`Resend invitation to ${r.candidate.name}`}
                              disabled={busy}
                              onClick={() => resend.mutate(r)}
                            >
                              <Icon name="mail" />
                            </ActionIcon>
                          </Tooltip>
                        )}
                        <MenuButton
                          variant="icon"
                          icon="more_vert"
                          label={`Actions for ${r.candidate.name}`}
                          ariaLabel={`Actions for ${r.candidate.name}`}
                          align="end"
                          items={rowItems(r)}
                        />
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Paper>
      )}
      {canInvite && <Text size="sm" c="dimmed" mt="md">Inviting here adds the candidate to this project only.</Text>}
      {asking && <ConfirmDialog {...asking} onClose={() => setAsking(null)} />}
      {changing && (
        <ChangeStartDialog
          invitation={changing.invitation}
          candidateName={changing.candidate.name}
          onClose={() => setChanging(null)}
          onDone={(text) => {
            setChanging(null);
            done(text);
            refresh();
          }}
        />
      )}
      {inviting && (
        <InviteToProjectDialog
          projectId={projectId}
          projectName={projectName}
          candidates={(candidates.data ?? []).filter((c) => !invitedIds.has(c.id))}
          onClose={() => setInviting(false)}
          onDone={(text, problem) => {
            setInviting(false);
            if (problem) failed(new Error(problem));
            else done(text);
            refresh();
            void qc.invalidateQueries({ queryKey: ["usage"] });
          }}
        />
      )}
    </>
  );
}
