import { Alert, Button, Group, Loader, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getProjects, type ProjectSummary } from "../../api";
import { useMe } from "../../shell/useMe";
import { EmptyState } from "../../ui/EmptyState";
import { Icon } from "../../ui/Icon";
import { AllProjects } from "./AllProjects";
import { ProjectDialog } from "./ProjectDialog";
import { canChangeState } from "./states";
import "./projects.css";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function ProjectCard({ project, onOpen }: { project: ProjectSummary; onOpen: () => void }) {
  const a = project.assessment;
  return (
    <Paper component="button" type="button" className="project-card" p="md" onClick={onOpen}>
      <Stack component="span" gap="xs" align="stretch">
        <ThemeIcon component="span" variant="light" size="lg" radius="md" aria-hidden>
          <Icon name="assignment" />
        </ThemeIcon>
        <Text component="span" fz="lg" fw={500}>{project.name}</Text>
        {project.description && <Text component="span" size="sm" c="dimmed">{project.description}</Text>}
        <Text component="span" size="sm" c="dimmed" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Icon name={a ? "quiz" : "upload_file"} size={18} />
          {a ? a.title : "No assessment uploaded yet"}
        </Text>
        <Text
          component="span"
          size="sm"
          c="dimmed"
          pt="sm"
          style={{ display: "flex", flexWrap: "wrap", gap: 16, borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          {a && <span><b>{plural(a.questionCount, "question")}</b></span>}
          {a && <span><b>{a.totalTimeMinutes}</b> min</span>}
          <span><b>{project.candidateCount}</b> {project.candidateCount === 1 ? "candidate" : "candidates"}</span>
        </Text>
      </Stack>
    </Paper>
  );
}

export function ProjectsPage() {
  const navigate = useNavigate();
  // notice: a toast from the page that sent us here; create: open New project (the dashboard's button).
  const state = useLocation().state as { notice?: string; create?: boolean } | null;
  // Read the notice once, then drop it from the history entry so back/reload don't replay it.
  const [notice] = useState(state?.notice);
  useEffect(() => {
    if (state?.notice || state?.create) navigate(".", { replace: true, state: null });
  }, [state?.notice, state?.create, navigate]);
  const me = useMe().data;
  const workspaceId = me?.currentWorkspaceId;
  const role = me?.workspaces.find((w) => w.id === workspaceId)?.role;
  const [creating, setCreating] = useState(state?.create === true);

  const projects = useQuery({ queryKey: ["projects", workspaceId], queryFn: getProjects });

  const all = projects.data ?? [];
  const active = all.filter((p) => p.status === "active");
  const open = (id: string) => navigate(`/app/projects/${id}`);

  return (
    <>
      <Group justify="space-between" align="flex-end" mb="lg">
        <div>
          <Title order={1}>Projects</Title>
          <Text c="dimmed">Each project holds one assessment, its candidates and their evaluations.</Text>
        </div>
        <Button leftSection={<Icon name="add" size={18} />} onClick={() => setCreating(true)}>
          New project
        </Button>
      </Group>
      <div role="status">
        {notice && (
          <Alert color="green" variant="light" role="presentation" mb="md">
            {notice}
          </Alert>
        )}
      </div>
      {projects.isError && (
        <Alert color="red" variant="light" role="alert" mb="md">
          {projects.error.message}
        </Alert>
      )}
      {projects.isPending ? (
        <Group role="status" gap="xs">
          <Loader size="sm" />
          <Text>Loading…</Text>
        </Group>
      ) : all.length > 0 ? (
        <Stack gap="sm">
          <Title order={2} size="h4">
            Active <Text span c="dimmed" inherit>· {active.length}</Text>
          </Title>
          <Text c="dimmed" size="sm">Open to candidates: you can invite people and they can take the test.</Text>
          {active.length > 0 ? (
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} mb="xl">
              {active.map((p) => (
                <ProjectCard key={p.id} project={p} onOpen={() => open(p.id)} />
              ))}
            </SimpleGrid>
          ) : (
            <Text c="dimmed" mb="xl">No active projects. Activate a ready project from the list below.</Text>
          )}
          <AllProjects projects={all} canAct={canChangeState(role)} />
        </Stack>
      ) : (
        !projects.isError && (
          <EmptyState icon={<Icon name="folder_open" size={28} />} title="No projects yet">
            Choose New project to start from a template or upload your own assessment JSON, then assign candidates.
          </EmptyState>
        )
      )}

      {creating && <ProjectDialog onClose={() => setCreating(false)} onSaved={(p) => open(p.id)} />}
    </>
  );
}
