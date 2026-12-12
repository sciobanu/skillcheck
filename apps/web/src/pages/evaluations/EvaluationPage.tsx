import { activitySummary, type CheckLevel, preformatted } from "@skillcheck/engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { Alert, Anchor, Avatar, Badge, Box, Button, Code, Group, Paper, ScrollArea, SegmentedControl, Stack, Table, Text, Textarea, Title, VisuallyHidden } from "@mantine/core";
import { Link, useParams } from "react-router-dom";
import {
  allowRetake,
  clearReview,
  getEvaluation,
  saveReview,
  type Decision,
  type EvaluationDetail,
  type ReviewView,
} from "../../api";
import { useMe } from "../../shell/useMe";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Fold } from "../../ui/Fold";
import { dur } from "../take/format";
import { Figure as Big, Stat } from "../../ui/Stat";
import { ResultChip } from "./EvaluationsTab";
import { DECISION_CHIP, DECISION_LABEL, activityText, anyActivity, dt, eventLines, extraTime, percent } from "./labels";
import { Icon, type IconName } from "../../ui/Icon";
import { Figure } from "../../ui/Figure";
import { StateError, StateLoading } from "../../ui/StateCard";
import { AttemptTimeline, ResultCharts } from "./Charts";

const CHECK_ICON: Record<CheckLevel, IconName> = { ok: "check_circle", warn: "warning", fail: "cancel", info: "info" };
const CHECK_COLOR: Record<CheckLevel, string> = {
  ok: "var(--mantine-color-green-light-color)",
  warn: "var(--mantine-color-yellow-light-color)",
  fail: "var(--mantine-color-red-light-color)",
  info: "var(--mantine-color-dimmed)",
};
const MINUTE = 60_000;

const BackLink = ({ to, children }: { to: string; children: string }) => (
  <Anchor component={Link} to={to} fw={500} size="sm" py="xs" display="inline-flex" style={{ alignItems: "center", gap: 6 }}>
    <Icon name="arrow_back" />{children}
  </Anchor>
);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

function DecisionForm({ attemptId, review, onSaved }: { attemptId: string; review: ReviewView | null; onSaved: (r: ReviewView | null, text: string) => void }) {
  const [decision, setDecision] = useState<Decision | null>(review?.decision ?? null);
  const [note, setNote] = useState(review?.note ?? "");
  const [error, setError] = useState("");
  useEffect(() => {
    setDecision(review?.decision ?? null);
    setNote(review?.note ?? "");
  }, [review]);

  const save = useMutation({
    mutationFn: (d: Decision) => saveReview(attemptId, { decision: d, note: note.trim() }),
    onSuccess: (r) => onSaved(r, "Decision saved"),
    onError: (e) => setError(e.message),
  });
  const clear = useMutation({
    mutationFn: () => clearReview(attemptId),
    onSuccess: () => onSaved(null, "Decision cleared"),
    onError: (e) => setError(e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!decision) return setError("Choose Advance, Hold or Reject first.");
    save.mutate(decision);
  };
  const busy = save.isPending || clear.isPending;

  return (
    <Paper component="form" p="lg" mt="md" onSubmit={submit}>
      <Title order={2}>Your decision</Title>
      <Text c="dimmed" size="sm">{review ? `Last saved ${dt(review.decidedAt)} by ${review.decidedBy}.` : "Not decided yet."}</Text>
      <SegmentedControl
        name="decision"
        aria-label="Decision"
        my="sm"
        value={decision ?? ""}
        onChange={(v) => setDecision(v as Decision)}
        data={(Object.keys(DECISION_LABEL) as Decision[]).map((k) => ({
          value: k,
          label: (
            <Group gap={6} wrap="nowrap" justify="center" c={`var(--mantine-color-${DECISION_CHIP[k][0]}-light-color)`}>
              <Icon name={DECISION_CHIP[k][1]} size={18} />
              {DECISION_LABEL[k]}
            </Group>
          ),
        }))}
      />
      <Textarea label="Notes for the hiring team" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <Alert color="red" variant="light" mt="sm">{error}</Alert>}
      <Group justify="flex-end" gap="xs" mt="md">
        {review && (
          <Button variant="subtle" disabled={busy} onClick={() => clear.mutate()}>Clear decision</Button>
        )}
        <Button type="submit" disabled={busy} leftSection={<Icon name="save" />}>Save decision</Button>
      </Group>
    </Paper>
  );
}

function Activity({ e }: { e: EvaluationDetail & { grade: NonNullable<EvaluationDetail["grade"]> } }) {
  const act = activitySummary(e.events, e.clock.submittedAt ?? e.clock.startedAt);
  const moved = anyActivity(act);
  const lines = eventLines(e);
  return (
    <Paper data-testid="activity-card" p="lg" mb="md">
      <Title order={2}>Activity during the assessment</Title>
      <Text mt={6}>
        {moved ? <><Icon name="visibility_off" /> The candidate {activityText(act)}.</> : <><Icon name="check_circle" /> The candidate stayed on the page the whole time.</>}
      </Text>
      {(e.offlineLateAnswers ?? 0) > 0 && (
        <Text>
          <Icon name="wifi_off" /> {e.offlineLateAnswers === 1 ? "1 answer was" : `${e.offlineLateAnswers} answers were`} received
          after time, allowed because the candidate's page reported a lost connection.
        </Text>
      )}
      <AttemptTimeline e={e} />
      {lines.length > 0 && (
        <ul className="evlist">
          {lines.map((l, i) => (
            <li key={i}>
              <time>{l.at}</time>
              <span>{l.incident ? <b className="ev-inc">{l.label}</b> : l.label}{l.rest}</span>
            </li>
          ))}
        </ul>
      )}
      <Text c="dimmed" size="sm" mt="xs">
        Candidates are told this is recorded. It is what the candidate's browser reported, so treat it as an indication, not proof. Leaving can have innocent reasons, such as a notification or a dropped connection: ask before drawing conclusions.
      </Text>
    </Paper>
  );
}

function Results({ e }: { e: EvaluationDetail & { grade: NonNullable<EvaluationDetail["grade"]> } }) {
  const g = e.grade;
  const factor = e.clock.timeFactor || 1;
  const byId = new Map(e.drawn.sections.map((s) => [s.id, s]));
  return (
    <>
      {g.checks.length > 0 && (
        <>
          <Title order={2} mt="xl" mb="xs">Thresholds</Title>
          <Stack component="ul" gap="xs" p={0} mt={0} mb="md" style={{ listStyle: "none" }}>
            {g.checks.map((c, i) => (
              <Group component="li" key={i} gap="sm" wrap="nowrap" align="flex-start">
                <Text component="span" c={CHECK_COLOR[c.level]} lh={1} mt={2}><Icon name={CHECK_ICON[c.level]} /></Text>
                <span>{c.text}</span>
              </Group>
            ))}
          </Stack>
          {e.drawn.hrOnly?.limitations && <Text c="dimmed" size="sm">{e.drawn.hrOnly.limitations}</Text>}
        </>
      )}
      <Activity e={e} />
      <Title order={2} mt="xl" mb="sm">Sections</Title>
      <Paper style={{ overflow: "hidden" }}>
        <ScrollArea type="auto">
          <Table miw={560} highlightOnHover={false}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Section</Table.Th>
                <Table.Th ta="right">Points</Table.Th>
                <Table.Th ta="right">Correct</Table.Th>
                <Table.Th ta="right">Time used</Table.Th>
                <Table.Th ta="right">Time limit</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {g.sections.map((s) => {
                const limit = byId.get(s.id)?.timeLimitMinutes;
                const used = e.clock.sectionTimes[s.id];
                return (
                  <Table.Tr key={s.id}>
                    <Table.Td><b>{s.id}</b> · {s.title}</Table.Td>
                    <Table.Td ta="right"><b>{s.points}</b> / {s.max}</Table.Td>
                    <Table.Td ta="right">{s.questions.filter((q) => q.correct).length} of {s.questions.length}</Table.Td>
                    <Table.Td ta="right">
                      {used === undefined ? "—" : dur(used)}
                      {e.clock.timedOut.includes(s.id) && <> <Badge size="sm" color="yellow">time out</Badge></>}
                    </Table.Td>
                    <Table.Td ta="right">{limit ? dur(limit * MINUTE * factor) : "—"}</Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Paper>
      <Title order={2} mt="xl" mb="sm">Answers</Title>
      <Stack gap="sm">
        {g.sections.map((s) => {
          const questions = new Map(byId.get(s.id)?.questions.map((q) => [q.id, q]));
          return (
            <Fold key={s.id} title={`${s.id} · ${s.title}`} right={<Text component="span" size="sm" c="dimmed">{s.points} / {s.max} pts</Text>}>
              <Stack component="ol" gap="sm" p={0} m={0} style={{ listStyle: "none" }}>
                {s.questions.map((r) => {
                  const q = questions.get(r.id);
                  const time = e.qtimes[r.id];
                  const color = r.correct ? "green" : "red";
                  return (
                    <Paper component="li" key={r.id} p="md" style={{ borderLeft: `4px solid var(--mantine-color-${color}-6)` }}>
                      <Group gap="xs" mb={4}>
                        <Text component="span" c={`var(--mantine-color-${color}-light-color)`} lh={1}>
                          <Icon name={r.correct ? "check_circle" : "cancel"} />
                        </Text>
                        <VisuallyHidden>{r.correct ? "Correct" : "Incorrect"}</VisuallyHidden>
                        <Text component="span" fw={600}>{r.id}</Text>
                        {e.flags.includes(r.id) && <Badge color="grape" leftSection={<Icon name="flag" size={14} />}>Flagged</Badge>}
                        {time !== undefined && <Text component="span" size="sm" c="dimmed">time on question {dur(time)}</Text>}
                        <Text component="span" size="sm" c="dimmed" ml="auto" style={{ fontVariantNumeric: "tabular-nums" }}>{r.points} / {r.max}</Text>
                      </Group>
                      {q && <Text style={{ whiteSpace: "pre-wrap" }}>{q.title}</Text>}
                      {q?.code && <Code block my="xs">{preformatted(q.code)}</Code>}
                      {q?.figure && <Figure figure={q.figure} />}
                      <Text><Text component="small" c="dimmed">Answer</Text> {r.given.length ? r.given.join("; ") : <Text component="i" c="dimmed">No answer</Text>}</Text>
                      {!r.correct && q && <Text><Text component="small" c="dimmed">Correct</Text> {q.correctAnswers.join("; ")}</Text>}
                      {q?.answerExplanation && <Text c="dimmed" size="sm">{q.answerExplanation}</Text>}
                    </Paper>
                  );
                })}
              </Stack>
            </Fold>
          );
        })}
      </Stack>
    </>
  );
}

/** One attempt's results with the decision form: the prototype's `evalDetail`. */
export function EvaluationPage() {
  const { attemptId = "" } = useParams();
  const qc = useQueryClient();
  const key = ["evaluation", attemptId];
  const evaluation = useQuery({ queryKey: key, queryFn: () => getEvaluation(attemptId) });
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const me = useMe().data;
  const workspace = me?.workspaces.find((w) => w.id === me.currentWorkspaceId);

  const retake = useMutation({
    mutationFn: (e: EvaluationDetail) => allowRetake(e.invitationId),
    onSuccess: (_, e) => {
      setMessage(`${e.candidate.name} can take ${e.project.name} again.`);
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["evaluations", e.project.id] });
      void qc.invalidateQueries({ queryKey: ["usage"] });
    },
  });

  const e = evaluation.data;
  if (!e) {
    return evaluation.isError ? (
      <>
        <BackLink to="/app/projects">Projects</BackLink>
        <StateError message={evaluation.error.message} />
      </>
    ) : (
      <StateLoading text="Loading…" />
    );
  }

  const decided = (review: ReviewView | null, text: string) => {
    qc.setQueryData<EvaluationDetail>(key, (old) => old && { ...old, review });
    void qc.invalidateQueries({ queryKey: ["evaluations", e.project.id] });
    setMessage(text);
  };
  const g = e.grade;
  // Only an active project takes retakes; the API refuses the others.
  const canRetake = e.canRetake && e.project.status === "active";
  const c = e.clock;
  const factor = c.timeFactor || 1;
  const pct = g ? percent(g.total, g.max) : 0;

  const downloadPdf = async () => {
    setPreparing(true);
    setPdfError("");
    try {
      // The PDF code and jsPDF load on first use, apart from the app bundle. Their file names change with every
      // release, so a page opened before one asks for files that are gone: only a reload gets the new ones.
      let pdf: typeof import("./pdf");
      let jspdf: typeof import("jspdf");
      try {
        pdf = await import("./pdf");
        jspdf = await pdf.loadJsPdf();
      } catch {
        setPdfError("Vettora was updated since you opened this page. Reload the page, then download the PDF again.");
        return;
      }
      const logo = workspace?.logoUrl ? await pdf.loadLogo(workspace.logoUrl) : null;
      await pdf.downloadEvaluationPdf(jspdf, e, { name: workspace?.name ?? "", color: workspace?.brandColor ?? "", logo });
    } catch {
      setPdfError("The PDF couldn't be created. Check your connection and try again.");
    } finally {
      setPreparing(false);
    }
  };

  return (
    <>
      <BackLink to={`/app/projects/${encodeURIComponent(e.project.id)}?tab=evaluations`}>{e.project.name}</BackLink>
      <Group justify="space-between" align="flex-end" gap="md" mt="xs" mb="xl">
        <Group gap="md" wrap="nowrap">
          <Avatar size={56} aria-hidden style={{ "--avatar-bg": "var(--terc)", "--avatar-color": "var(--onterc)" } as CSSProperties}>
            {initials(e.candidate.name)}
          </Avatar>
          <Box>
            <Title order={1}>{e.candidate.name}</Title>
            <Text c="dimmed">{e.drawn.title}</Text>
          </Box>
        </Group>
        {(g || canRetake) && (
          <Group gap="xs">
            {g && (
              <Button loading={preparing} leftSection={<Icon name="picture_as_pdf" />} onClick={() => void downloadPdf()}>
                {preparing ? "Preparing…" : "Download PDF"}
              </Button>
            )}
            {canRetake && (
              <Button variant="outline" color="red" disabled={retake.isPending} leftSection={<Icon name="restart_alt" />} onClick={() => setAsking(true)}>
                Allow retake
              </Button>
            )}
          </Group>
        )}
      </Group>
      {/* Alert always has a role, so it is a note; the live region stays mounted so a later message is announced. */}
      <div role="status">
        {message && <Alert color="green" variant="light" role="note" mb="md">{message}</Alert>}
      </div>
      {pdfError && <Alert color="red" variant="light" mb="md">{pdfError}</Alert>}
      {retake.isError && <Alert color="red" variant="light" mb="md">{retake.error.message}</Alert>}

      {!g ? (
        <Text c="dimmed">This attempt is still in progress.</Text>
      ) : (
        <>
          <Box style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))", gap: "var(--mantine-spacing-sm)" }}>
            <Stat label="Score" hero>
              <Big value={g.total} of={`/ ${g.max}`} />
              <Box h={6} my={6} style={{ borderRadius: 3, overflow: "hidden", background: "rgb(255 255 255 / 0.25)" }}>
                <Box h="100%" style={{ width: `${pct}%`, borderRadius: 3, background: "#fff" }} />
              </Box>
              <Text size="sm" c="dimmed">{pct}%</Text>
            </Stat>
            <Stat label="Time spent">
              <Big value={c.submittedAt === null ? "—" : dur(c.submittedAt - c.startedAt)} />
              <Text size="sm" c="dimmed">
                limit {dur(e.drawn.totalTimeMinutes * MINUTE * factor)}
                {factor > 1 && ` (${extraTime(factor)} extra time)`}
                {c.autoSubmitted && " · submitted when time ran out"}
              </Text>
            </Stat>
            <Stat label="Result">
              <Box py={6}>{g.result ? <ResultChip result={g.result} /> : <Text fz={20}>—</Text>}</Box>
              <Text size="sm" c="dimmed">Provisional. Review the answers before deciding.</Text>
            </Stat>
            <Stat label="Submitted">
              <Text fz={20} py={6}>{dt(c.submittedAt)}</Text>
              <Text size="sm" c="dimmed">started {dt(c.startedAt)}</Text>
            </Stat>
          </Box>
          <ResultCharts e={{ ...e, grade: g }} />
          <DecisionForm key={e.attemptId} attemptId={e.attemptId} review={e.review} onSaved={decided} />
          {e.fields.length > 0 && (
            <Paper p="lg" mt="md" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))", gap: "12px 20px" }}>
              {e.fields.map((f, i) => (
                <div key={i}>
                  <Text size="sm" c="dimmed">{f.title}</Text>
                  <Text fw={500} style={{ overflowWrap: "anywhere" }}>{f.value || "—"}</Text>
                </div>
              ))}
            </Paper>
          )}
          <Results e={{ ...e, grade: g }} />
        </>
      )}

      {e.previous.length > 0 && (
        <>
          <Title order={2} mt="xl" mb="sm">Previous attempts</Title>
          <Paper component="ul" p="lg" m={0} style={{ listStyle: "none" }}>
            {e.previous.map((p) => (
              <li key={p.attemptId}>
                {p.submittedAt !== null ? (
                  <Anchor component={Link} to={`/app/evaluations/${encodeURIComponent(p.attemptId)}`}>
                    {dt(p.submittedAt)}
                    {p.score && ` · ${p.score.total} / ${p.score.max} (${percent(p.score.total, p.score.max)}%)`}
                  </Anchor>
                ) : (
                  <span>Started {dt(p.startedAt)} · in progress</span>
                )}
              </li>
            ))}
          </Paper>
        </>
      )}

      {asking && (
        <ConfirmDialog
          title="Allow retake"
          text={`Allow ${e.candidate.name} to take ${e.project.name} again? The earlier attempt is kept and the new one counts as a candidate this month.`}
          confirmLabel="Allow retake"
          onConfirm={() => retake.mutate(e)}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
