import { Badge, Box, Button, Code, Group, List, Paper, ScrollArea, SimpleGrid, Stack, Table, Text, ThemeIcon, Title, VisuallyHidden } from "@mantine/core";
import type { ReactNode } from "react";
import { assessmentSummary, candidateMaxPoints, sectionCandidatePoints, type Question, preformatted } from "@skillcheck/engine";
import type { ProjectDetail } from "../../api";
import { downloadAssessment } from "./download";
import { Fold } from "../../ui/Fold";
import { Icon } from "../../ui/Icon";
import { Figure } from "../../ui/Figure";

type WithFile = ProjectDetail & { assessment: NonNullable<ProjectDetail["assessment"]> };

const when = (t: number) =>
  new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** "Uploaded by Ana at 12 Dec 2026, 09:41" (no seconds); without the name for files from before it was recorded. */
export const uploadedLine = (p: Pick<ProjectDetail, "uploadedAt" | "uploadedBy">): string =>
  p.uploadedAt === null ? "" : p.uploadedBy ? `Uploaded by ${p.uploadedBy} at ${when(p.uploadedAt)}` : `Uploaded at ${when(p.uploadedAt)}`;

function thresholds(file: WithFile["assessment"]): string[] {
  const h = file.hrOnly;
  if (!h) return [];
  const lines: string[] = [];
  if (h.provisionalMinimumTotal !== undefined)
    lines.push(`Minimum total: ${h.provisionalMinimumTotal} of ${candidateMaxPoints(file)} points`);
  for (const [id, min] of Object.entries(h.minimumSectionPoints ?? {})) lines.push(`Section ${id}: at least ${min} points`);
  if (h.requiredCorrectQuestionIds?.length) lines.push(`Must be correct: ${h.requiredCorrectQuestionIds.join(", ")}`);
  const c = h.concentrationComparison;
  if (c) lines.push(`Concentration: warn when ${c.late} scores ${c.warningDeclinePoints} percentage points below ${c.early}`);
  return lines;
}

export function AssessmentView({ project, onEdit }: { project: WithFile; onEdit?: ((question: Question) => void) | undefined }) {
  const file = project.assessment;
  const summary = assessmentSummary(file);
  const lines = thresholds(file);

  return (
    <>
      <Paper p="lg">
        <Group justify="space-between" align="center" mb="xs">
          <Title order={2}>{file.title}</Title>
          <Button variant="default" size="sm" leftSection={<Icon name="download" size={18} />} onClick={() => downloadAssessment(file)}>
            Download JSON
          </Button>
        </Group>
        {file.description && <Text c="dimmed" style={{ whiteSpace: "pre-wrap" }}>{file.description}</Text>}
        <Group gap={6} mt="sm">
          {file.shuffleQuestions && <Badge color="gray" tt="none" leftSection={<Icon name="shuffle" size={14} />}>Questions shuffled</Badge>}
          {file.shuffleOptions && <Badge color="gray" tt="none" leftSection={<Icon name="shuffle" size={14} />}>Options shuffled</Badge>}
          {summary.pooled && <Badge color="gray" tt="none" leftSection={<Icon name="casino" size={14} />}>Random question pools</Badge>}
        </Group>
        <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md" mt="md">
          <Fact label="Time limit">{file.totalTimeMinutes} min</Fact>
          <Fact label="Questions per candidate" note={summary.pooled ? `from ${summary.fileQuestionCount} in the file` : undefined}>
            {summary.questionCount}
          </Fact>
          <Fact label="Points per candidate">{summary.points}</Fact>
          <Fact label="File">
            {project.fileName ?? "—"}
            {project.uploadedAt !== null && (
              <Group gap={6} wrap="nowrap" c="dimmed">
                <Icon name="person" size={15} />
                <Text size="sm" c="dimmed">{uploadedLine(project)}</Text>
              </Group>
            )}
          </Fact>
        </SimpleGrid>
        <ScrollArea type="auto" mt="md">
          <Table highlightOnHover={false} miw={480}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Section</Table.Th>
                <Table.Th ta="right">Questions</Table.Th>
                <Table.Th ta="right">Points</Table.Th>
                <Table.Th ta="right">Time limit</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {file.sections.map((s) => (
                <Table.Tr key={s.id}>
                  <Table.Td><b>{s.id}</b> · {s.title}</Table.Td>
                  <Table.Td ta="right">
                    {s.pickQuestions && s.pickQuestions < s.questions.length ? `${s.pickQuestions} of ${s.questions.length}` : s.questions.length}
                  </Table.Td>
                  <Table.Td ta="right">{sectionCandidatePoints(s)}</Table.Td>
                  <Table.Td ta="right">{s.timeLimitMinutes ? `${s.timeLimitMinutes} min` : "—"}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
        {lines.length > 0 && (
          <>
            <Title order={3} mt="lg" mb="xs">Thresholds (not shown to candidates)</Title>
            <List
              spacing="xs"
              center
              icon={
                <ThemeIcon variant="light" color="blue" radius="xl" size={22}>
                  <Icon name="info" size={14} />
                </ThemeIcon>
              }
            >
              {lines.map((l) => (
                <List.Item key={l}>{l}</List.Item>
              ))}
            </List>
            {file.hrOnly?.limitations && <Text size="sm" c="dimmed" mt="sm">{file.hrOnly.limitations}</Text>}
          </>
        )}
      </Paper>

      <Fold title="Questions and answers" summary="Edit any question here">
        {file.sections.map((s) => (
          <Box key={s.id} component="section" mb="md">
            <Title order={3} mb="xs">{s.id} · {s.title}</Title>
            {s.description && <Text size="sm" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>{s.description}</Text>}
            <Stack component="ol" gap="sm" mt="sm" p={0} m={0} className="qa-list">
              {s.questions.map((q) => (
                <Paper component="li" key={q.id} p="sm" className="qa-item">
                  <Group gap="xs" align="center">
                    <Text fz={13} fw={500} c="dimmed">{q.id} · {q.type === "CHECKBOX" ? "Select all" : "Single choice"} · {q.points} pts</Text>
                    {onEdit && (
                      <Button variant="subtle" size="xs" ml="auto" leftSection={<Icon name="edit" size={16} />} onClick={() => onEdit(q)}>
                        Edit
                      </Button>
                    )}
                  </Group>
                  <Text my={4} style={{ whiteSpace: "pre-wrap" }}>{q.title}</Text>
                  {q.code && <Code block my="xs">{preformatted(q.code)}</Code>}
                  {q.figure && <Figure figure={q.figure} />}
                  <Box component="ul" fz={14} mt={6} mb={0} pl={20}>
                    {q.options.map((o) => (
                      <li key={o} className={q.correctAnswers.includes(o) ? "qa-right" : undefined}>
                        {o}
                        {q.correctAnswers.includes(o) && <VisuallyHidden component="span"> (correct)</VisuallyHidden>}
                      </li>
                    ))}
                  </Box>
                  {q.answerExplanation && <Text size="sm" c="dimmed" my={4}>{q.answerExplanation}</Text>}
                </Paper>
              ))}
            </Stack>
          </Box>
        ))}
      </Fold>
    </>
  );
}

/** One labelled fact of the assessment card; `note` is a small line under the value. */
function Fact({ label, note, children }: { label: string; note?: string | undefined; children: ReactNode }) {
  return (
    <Box>
      <Text size="sm" c="dimmed">{label}</Text>
      <Text component="div" fw={500} style={{ overflowWrap: "anywhere" }}>{children}</Text>
      {note && <Text size="sm" c="dimmed">{note}</Text>}
    </Box>
  );
}
