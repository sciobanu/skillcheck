import { Badge, Box, Button, Group, Paper, ScrollArea, Select, Table, Text, TextInput, Title, UnstyledButton } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { getEvaluations, type Decision, type EvaluationRow } from "../../api";
import { dur } from "../take/format";
import { downloadEvaluationsCsv } from "./csv";
import {
  DECISION_CHIP,
  DECISION_LABEL,
  RESULT_CHIP,
  RESULT_LABEL,
  activityText,
  dt,
  extraTime,
  percent,
  type Result,
} from "./labels";
import "./evaluations.css";
import { EmptyState } from "../../ui/EmptyState";
import { Icon } from "../../ui/Icon";
import { StateError, StateLoading } from "../../ui/StateCard";
import { StatusBadge } from "../../ui/StatusBadge";

type SortKey = "name" | "score" | "time" | "submitted";
type Filters = {
  q: string;
  status: "all" | EvaluationRow["status"];
  result: "all" | Result;
  decision: "all" | "none" | Decision;
};

const sortValue: Record<SortKey, (r: EvaluationRow) => string | number> = {
  name: (r) => r.candidate.name.toLowerCase(),
  score: (r) => (r.score ? (r.score.max ? r.score.total / r.score.max : 0) : -1),
  time: (r) => r.timeSpentMs ?? -1,
  submitted: (r) => r.submittedAt ?? 0,
};

function narrow(rows: EvaluationRow[], f: Filters, sort: SortKey, dir: 1 | -1): EvaluationRow[] {
  const q = f.q.trim().toLowerCase();
  return rows
    .filter((r) => !q || `${r.candidate.name} ${r.candidate.email}`.toLowerCase().includes(q))
    .filter((r) => f.status === "all" || r.status === f.status)
    .filter((r) => f.result === "all" || (r.score !== null && r.score.result === f.result))
    .filter(
      (r) =>
        f.decision === "all" ||
        (r.score !== null && (f.decision === "none" ? !r.review : r.review?.decision === f.decision)),
    )
    .sort((x, y) => {
      const a = sortValue[sort](x);
      const b = sortValue[sort](y);
      return (a < b ? -1 : a > b ? 1 : 0) * dir;
    });
}

export function StatusChip({ status }: { status: EvaluationRow["status"] }) {
  if (status === "not_started") return <StatusBadge status={status} color="gray">Not started</StatusBadge>;
  if (status === "in_progress")
    return <StatusBadge status={status} color="blue" icon={<Icon name="timer" size={14} />}>In progress</StatusBadge>;
  return <StatusBadge status={status} color="green" icon={<Icon name="check" size={14} />}>Submitted</StatusBadge>;
}

export function ResultChip({ result }: { result: Result }) {
  const [color, icon] = RESULT_CHIP[result];
  return <StatusBadge status={result} color={color} icon={<Icon name={icon} size={14} />}>{RESULT_LABEL[result]}</StatusBadge>;
}

export function DecisionChip({ decision }: { decision: Decision }) {
  const [color, icon] = DECISION_CHIP[decision];
  return <StatusBadge status={decision} color={color} icon={<Icon name={icon} size={14} />}>{DECISION_LABEL[decision]}</StatusBadge>;
}

/** A tile with a small label; `hero` paints it on the brand gradient, with the dimmed text turned light. */
export function Stat({ label, hero, children }: { label: string; hero?: boolean; children: ReactNode }) {
  return (
    <Paper
      data-testid="stat"
      p="md"
      style={
        hero
          ? ({
              background: "linear-gradient(120deg, var(--hero1), var(--hero2))",
              color: "#fff",
              borderColor: "transparent",
              "--mantine-color-dimmed": "rgb(255 255 255 / 0.85)",
            } as CSSProperties)
          : undefined
      }
    >
      <Text size="sm" fw={500} c="dimmed">{label}</Text>
      {children}
    </Paper>
  );
}

/** The big number of a tile; `of` is the smaller "/ total" after it. */
export const Figure = ({ value, of }: { value: ReactNode; of?: ReactNode }) => (
  <Text fz={32} lh={1.15} style={{ fontVariantNumeric: "tabular-nums" }}>
    {value}
    {of !== undefined && <Text component="span" fz={18} c="dimmed" ml={4}>{of}</Text>}
  </Text>
);

/** The project's evaluations: one row per invitation, the latest submitted attempt's results. */
export function EvaluationsTab({ projectId, hasFile }: { projectId: string; hasFile: boolean }) {
  const navigate = useNavigate();
  const evaluations = useQuery({
    queryKey: ["evaluations", projectId],
    queryFn: () => getEvaluations(projectId),
    enabled: hasFile,
  });
  const [f, setF] = useState<Filters>({ q: "", status: "all", result: "all", decision: "all" });
  const [sort, setSort] = useState<SortKey>("submitted");
  const [dir, setDir] = useState<1 | -1>(-1);

  if (!hasFile)
    return (
      <EmptyState icon={<Icon name="upload_file" />} title="Upload the assessment first">
        Open the Assessment tab and upload the JSON file with the questions.
      </EmptyState>
    );
  if (evaluations.isError) return <StateError message={evaluations.error.message} />;
  const v = evaluations.data;
  if (!v) return <StateLoading text="Loading…" />;
  if (v.rows.length === 0)
    return (
      <EmptyState icon={<Icon name="person_add" />} title="No candidates invited yet">
        Invite candidates from the Candidates page.
      </EmptyState>
    );

  const sub = v.rows.filter((r) => r.score !== null);
  const avg = sub.length ? Math.round((sub.reduce((t, r) => t + (r.score!.max ? r.score!.total / r.score!.max : 0), 0) / sub.length) * 100) : null;
  const avgTime = sub.length ? sub.reduce((t, r) => t + (r.timeSpentMs ?? 0), 0) / sub.length : null;
  const rows = narrow(v.rows, f, sort, dir);
  const set = <K extends keyof Filters>(k: K, value: Filters[K]) => setF((old) => ({ ...old, [k]: value }));
  const sortBy = (k: SortKey) => {
    if (sort === k) setDir((d) => (d === 1 ? -1 : 1));
    else {
      setSort(k);
      setDir(k === "name" ? 1 : -1);
    }
  };
  const open = (r: EvaluationRow) => r.attemptId && navigate(`/app/evaluations/${encodeURIComponent(r.attemptId)}`);
  const sortable = (k: SortKey, label: string, numeric = false) => (
    <Table.Th ta={numeric ? "right" : undefined} aria-sort={sort === k ? (dir === 1 ? "ascending" : "descending") : undefined}>
      <UnstyledButton onClick={() => sortBy(k)} fw="inherit" fz="inherit" style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
        {label}
        {sort === k && <Icon name={dir === 1 ? "arrow_upward" : "arrow_downward"} size={16} />}
      </UnstyledButton>
    </Table.Th>
  );

  return (
    <>
      <Box style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))", gap: "var(--mantine-spacing-sm)" }}>
        <Stat label="Submitted"><Figure value={sub.length} of={`/ ${v.rows.length}`} /></Stat>
        <Stat label="Average score"><Figure value={avg === null ? "—" : `${avg}%`} /></Stat>
        <Stat label="Average time spent">
          <Figure value={avgTime === null ? "—" : dur(avgTime)} />
          {v.project.totalTimeMinutes !== null && <Text size="sm" c="dimmed">limit {v.project.totalTimeMinutes}:00</Text>}
        </Stat>
        <Stat label="Meet thresholds"><Figure value={sub.filter((r) => r.score!.result === "ok").length} of={`/ ${sub.length}`} /></Stat>
        <Stat label="Decided"><Figure value={sub.filter((r) => r.review).length} of={`/ ${sub.length}`} /></Stat>
      </Box>
      <Group gap="xs" mt="lg">
        <TextInput
          type="search"
          placeholder="Search candidates"
          aria-label="Search candidates"
          leftSection={<Icon name="search" size={18} />}
          value={f.q}
          onChange={(e) => set("q", e.target.value)}
        />
        <Select
          aria-label="Status"
          allowDeselect={false}
          w={170}
          data={[
            { value: "all", label: "Any status" },
            { value: "submitted", label: "Submitted" },
            { value: "in_progress", label: "In progress" },
            { value: "not_started", label: "Not started" },
          ]}
          value={f.status}
          onChange={(v) => v && set("status", v as Filters["status"])}
        />
        <Select
          aria-label="Result"
          allowDeselect={false}
          w={190}
          data={[{ value: "all", label: "Any result" }, ...(Object.keys(RESULT_LABEL) as Result[]).map((k) => ({ value: k, label: RESULT_LABEL[k] }))]}
          value={f.result}
          onChange={(v) => v && set("result", v as Filters["result"])}
        />
        <Select
          aria-label="Decision"
          allowDeselect={false}
          w={170}
          data={[
            { value: "all", label: "Any decision" },
            { value: "none", label: "Not decided" },
            ...(Object.keys(DECISION_LABEL) as Decision[]).map((k) => ({ value: k, label: DECISION_LABEL[k] })),
          ]}
          value={f.decision}
          onChange={(v) => v && set("decision", v as Filters["decision"])}
        />
      </Group>
      <Group justify="space-between" mt="xl" mb="sm">
        <Title order={2}>Evaluations</Title>
        {sub.length > 0 && (
          <Button variant="subtle" leftSection={<Icon name="download" />} onClick={() => downloadEvaluationsCsv(v)}>
            Download CSV
          </Button>
        )}
      </Group>
      {rows.length === 0 ? (
        <EmptyState icon={<Icon name="filter_alt_off" />} title="No candidates match">
          Change the search or the filters.
        </EmptyState>
      ) : (
        <Paper withBorder style={{ overflow: "hidden" }}>
          <ScrollArea type="auto">
            <Table highlightOnHover={false} miw={960}>
              <Table.Thead>
                <Table.Tr>
                  {sortable("name", "Candidate")}
                  <Table.Th>Status</Table.Th>
                  {sortable("score", "Score", true)}
                  <Table.Th>Result</Table.Th>
                  <Table.Th>Decision</Table.Th>
                  {sortable("time", "Time spent", true)}
                  <Table.Th>Activity</Table.Th>
                  {sortable("submitted", "Submitted")}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => {
                  const g = r.score;
                  const act = r.activity;
                  return (
                    <Table.Tr
                      key={r.invitationId}
                      className={r.attemptId ? "ev-click" : undefined}
                      data-clickable={r.attemptId ? "" : undefined}
                      tabIndex={r.attemptId ? 0 : undefined}
                      onClick={() => open(r)}
                      onKeyDown={(e) => e.key === "Enter" && open(r)}
                    >
                      <Table.Td>
                        <Text fw={500}>{r.candidate.name}</Text>
                        <Text size="xs" c="dimmed">{r.candidate.email}</Text>
                      </Table.Td>
                      <Table.Td><StatusChip status={r.status} /></Table.Td>
                      <Table.Td ta="right">
                        {g && <><b>{g.total}</b> / {g.max} <Text component="small" c="dimmed">{percent(g.total, g.max)}%</Text></>}
                      </Table.Td>
                      <Table.Td>{g?.result && <ResultChip result={g.result} />}</Table.Td>
                      <Table.Td>{g && r.review && <DecisionChip decision={r.review.decision} />}</Table.Td>
                      <Table.Td ta="right">
                        {r.timeSpentMs !== null && dur(r.timeSpentMs)}
                        {g && r.autoSubmitted && <> <Badge size="sm" color="yellow" title="Submitted automatically when the time ran out">time out</Badge></>}
                        {g && r.timeFactor > 1 && <> <Badge size="sm" color="teal">{extraTime(r.timeFactor)} time</Badge></>}
                      </Table.Td>
                      <Table.Td>
                        {act &&
                          (act.leaves || act.closes || act.pastes || act.captures || act.selects ? (
                            <Badge size="sm" color="yellow" title={activityText(act)} leftSection={<Icon name="visibility_off" size={14} />}>
                              {[act.leaves || !(act.closes || act.captures || act.selects) ? `${act.leaves}× left` : "", act.closes ? `${act.closes}× closed` : "", act.captures ? `${act.captures}× capture` : "", act.selects ? `${act.selects}× select` : ""]
                                .filter(Boolean)
                                .join(" · ")}
                            </Badge>
                          ) : (
                            <Text c="dimmed" size="sm">—</Text>
                          ))}
                      </Table.Td>
                      <Table.Td>{r.submittedAt !== null && dt(r.submittedAt)}</Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Paper>
      )}
    </>
  );
}
