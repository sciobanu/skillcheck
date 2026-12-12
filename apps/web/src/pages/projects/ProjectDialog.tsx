import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge, Button, Divider, Group, NumberInput, Paper, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { useState, type FormEvent } from "react";
import { createFromTemplate, createProject, getTemplates, updateProject, type ProjectDetail } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Fold } from "../../ui/Fold";
import { FormError } from "../AuthCard";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Creates a project, blank or from a template, or edits `project` when given. Mounted only while open. */
export function ProjectDialog({
  project,
  onClose,
  onSaved,
}: {
  project?: ProjectDetail;
  onClose: () => void;
  onSaved: (saved: ProjectDetail) => void;
}) {
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [welcome, setWelcome] = useState(project?.welcome ?? "");
  const [linkDays, setLinkDays] = useState(String(project?.linkDays ?? 14));
  const [error, setError] = useState<string>();

  const save = useMutation({
    mutationFn: (b: { name: string; description: string; welcome: string; linkDays?: number }) =>
      project ? updateProject(project.id, b) : createProject(b),
    onSuccess: onSaved,
    onError: (e) => setError(e.message),
  });
  const templates = useQuery({ queryKey: ["templates"], queryFn: getTemplates, enabled: !project });
  const fromTemplate = useMutation({
    mutationFn: createFromTemplate,
    onSuccess: onSaved,
    onError: (e) => setError(e.message),
  });
  const busy = save.isPending || fromTemplate.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Enter a project name.");
    const days = Number(linkDays);
    if (project && !(Number.isInteger(days) && days >= 1 && days <= 90)) return setError("Links expire after 1 to 90 days.");
    setError(undefined);
    save.mutate({ name: trimmed, description: description.trim(), welcome: welcome.trim(), ...(project && { linkDays: days }) });
  };

  return (
    <Dialog open title={project ? "Edit project" : "New project"} onClose={onClose}>
      {!project && templates.data && templates.data.length > 0 && (
        <Stack gap="md" mb="md">
          <Fold
            order={3}
            title="Start from a template"
            summary={<Badge color="gray" variant="light">{plural(templates.data.length, "template")}</Badge>}
          >
            <Stack gap="xs">
              {templates.data.map((t) => (
                <Paper key={t.id} p="sm">
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <Stack gap={2}>
                      <Text fw={600}>{t.title}</Text>
                      <Text size="xs" c="dimmed">{plural(t.questionCount, "question")} · {t.totalTimeMinutes} min</Text>
                      <Text size="xs" c="dimmed" lineClamp={2}>{t.description}</Text>
                    </Stack>
                    <Button variant="light" size="sm" disabled={busy} aria-label={`Use template ${t.title}`} onClick={() => fromTemplate.mutate(t.id)}>
                      Use
                    </Button>
                  </Group>
                </Paper>
              ))}
            </Stack>
          </Fold>
          <Divider label={<Title order={3} size="sm" fw={500}>Or start with a blank project</Title>} labelPosition="center" />
        </Stack>
      )}
      <form onSubmit={submit} noValidate>
        <Stack gap="md">
          <TextInput label="Name" value={name} maxLength={80} placeholder="e.g. Backend developer, spring round" onChange={(e) => setName(e.target.value)} />
          <TextInput
            label="Description (internal)"
            description="Only members of your organization see this, never candidates."
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Textarea
            label="Welcome message for candidates"
            autosize
            minRows={3}
            value={welcome}
            maxLength={600}
            placeholder="Shown on the candidate's assessment card and before they start"
            onChange={(e) => setWelcome(e.target.value)}
          />
          {project && (
            <NumberInput
              label="Links expire after (days)"
              min={1}
              max={90}
              allowDecimal={false}
              clampBehavior="none"
              value={linkDays}
              onChange={(v) => setLinkDays(String(v))}
            />
          )}
        </Stack>
        <FormError message={error} />
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{project ? "Save" : "Create"}</Button>
        </Group>
      </form>
    </Dialog>
  );
}
