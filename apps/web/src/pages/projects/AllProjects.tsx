import { ActionIcon, Anchor, Box, Button, Group, ScrollArea, Table, Text, TextInput, Tooltip } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { changeProjectStatus, type ProjectAction, type ProjectStatus, type ProjectSummary } from "../../api";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Fold } from "../../ui/Fold";
import { Icon } from "../../ui/Icon";
import { MenuButton } from "../../ui/MenuButton";
import { Pager } from "../../ui/Pager";
import { Toast, type ToastMessage } from "../../ui/Toast";
import { dmy } from "../members/dates";
import { ProjectStateBadge } from "./ProjectStateBadge";
import { ACTIONS, MENU_ACTIONS, STATES, STATE_LABEL, erasedAt, mainAction } from "./states";

const PAGE_SIZES = [10, 25, 50];

export { pageWindow } from "../../ui/Pager";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const day = (t: number) => dmy(new Date(t));

type Asking = { project: ProjectSummary; action: ProjectAction };

/** Every project in any state, with search, a state filter, pages and (for Owner and Admin) the state actions. */
export function AllProjects({ projects, canAct }: { projects: ProjectSummary[]; canAct: boolean }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ProjectStatus | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [message, setMessage] = useState<ToastMessage | null>(null);

  const change = useMutation({
    mutationFn: ({ project, action }: Asking) => changeProjectStatus(project.id, action),
    onSuccess: (_, { action }) => {
      setMessage({ text: ACTIONS[action].toast, at: Date.now(), tone: "success" });
      return queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e) => setMessage({ text: e.message, at: Date.now() }),
  });

  const run = (project: ProjectSummary, action: ProjectAction) =>
    ACTIONS[action].confirm ? setAsking({ project, action }) : change.mutate({ project, action });

  const needle = search.trim().toLowerCase();
  const shown = projects.filter(
    (p) =>
      (!filter || p.status === filter) &&
      (!needle || p.name.toLowerCase().includes(needle) || p.description.toLowerCase().includes(needle)),
  );
  const pages = Math.max(1, Math.ceil(shown.length / size));
  const current = Math.min(page, pages);
  const from = (current - 1) * size;
  const rows = shown.slice(from, from + size);

  const chip = (state: ProjectStatus | null, label: string, count: number) => (
    <Button
      key={label}
      size="xs"
      radius="xl"
      variant={filter === state ? "light" : "default"}
      aria-pressed={filter === state}
      onClick={() => {
        setFilter(state);
        setPage(1);
      }}
    >
      {label} {count}
    </Button>
  );

  return (
    <>
      <Fold
        defaultOpen
        icon={<Icon name="folder" />}
        title="All projects"
        summary={`· ${projects.length} Every project in any state: drafts, ready, paused, archived and recently deleted.`}
      >
        <Group gap="xs" mb="md">
          <TextInput
            type="search"
            placeholder="Search projects"
            aria-label="Search projects"
            leftSection={<Icon name="search" size={18} />}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <Box flex={1} />
          {chip(null, "All", projects.length)}
          {STATES.map((s) => chip(s, STATE_LABEL[s], projects.filter((p) => p.status === s).length))}
        </Group>
        <ScrollArea type="auto">
          <Table highlightOnHover verticalSpacing="sm" miw={720}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th scope="col">Project</Table.Th>
                <Table.Th scope="col">State</Table.Th>
                <Table.Th scope="col">Assessment</Table.Th>
                <Table.Th scope="col">Candidates</Table.Th>
                <Table.Th scope="col">Last change</Table.Th>
                <Table.Th scope="col" ta="right">Actions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((p) => (
                <Row key={p.id} project={p} canAct={canAct} onAction={(a) => run(p, a)} busy={change.isPending} />
              ))}
              {rows.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Text c="dimmed" ta="center" py="md">No projects match.</Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>
        <Pager
          label="Pages of projects"
          page={current}
          pages={pages}
          onPage={setPage}
          perPage={size}
          perPageOptions={PAGE_SIZES}
          onPerPage={(n) => {
            setSize(n);
            setPage(1);
          }}
          summary={shown.length === 0 ? "0 of 0" : `${from + 1}–${from + rows.length} of ${shown.length}`}
        />
      </Fold>
      {asking && (
        <ConfirmDialog
          title={ACTIONS[asking.action].confirm!.title}
          text={ACTIONS[asking.action].confirm!.text(asking.project.name)}
          confirmLabel={ACTIONS[asking.action].label}
          danger={ACTIONS[asking.action].danger}
          onConfirm={() => change.mutate(asking)}
          onClose={() => setAsking(null)}
        />
      )}
      <Toast message={message} />
    </>
  );
}

function Row({
  project: p,
  canAct,
  busy,
  onAction,
}: {
  project: ProjectSummary;
  canAct: boolean;
  busy: boolean;
  onAction: (a: ProjectAction) => void;
}) {
  const deleted = p.status === "deleted";
  const main = mainAction(p);
  const menu = MENU_ACTIONS[p.status];
  const a = p.assessment;
  return (
    <Table.Tr>
      <Table.Th scope="row" fw={400}>
        {deleted ? <Text fw={500} c="dimmed">{p.name}</Text> : <Anchor component={Link} to={`/app/projects/${p.id}`} fw={500}>{p.name}</Anchor>}
        {deleted && p.deletedAt !== null ? (
          <Text size="xs" c="dimmed">Erased for good on {day(erasedAt(p.deletedAt))}</Text>
        ) : (
          p.description && <Text size="xs" c="dimmed">{p.description}</Text>
        )}
      </Table.Th>
      <Table.Td><ProjectStateBadge status={p.status} /></Table.Td>
      <Table.Td c="dimmed">{a ? `${plural(a.questionCount, "question")} · ${a.totalTimeMinutes} min` : "Not uploaded yet"}</Table.Td>
      <Table.Td>{p.candidateCount}</Table.Td>
      <Table.Td c="dimmed">{day(p.lastChangeAt)}</Table.Td>
      <Table.Td>
        {canAct && (
          <Group gap={4} justify="flex-end" wrap="nowrap">
            {main && (
              <Tooltip label={ACTIONS[main].label}>
                <ActionIcon
                  variant="subtle"
                  size="lg"
                  radius="xl"
                  aria-label={`${ACTIONS[main].label} ${p.name}`}
                  disabled={busy}
                  onClick={() => onAction(main)}
                >
                  <Icon name={ACTIONS[main].icon} />
                </ActionIcon>
              </Tooltip>
            )}
            {menu.length > 0 && (
              <MenuButton
                variant="icon"
                icon="more_vert"
                align="end"
                withinPortal
                label={`More actions for ${p.name}`}
                items={menu.map((action) => ({
                  label: ACTIONS[action].label,
                  icon: ACTIONS[action].icon,
                  danger: ACTIONS[action].danger,
                  disabled: busy,
                  onSelect: () => onAction(action),
                }))}
              />
            )}
          </Group>
        )}
      </Table.Td>
    </Table.Tr>
  );
}
