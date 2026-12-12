import { Alert, Badge, Box, Button, Code, Group, Paper, SimpleGrid, Text, ThemeIcon } from "@mantine/core";
import { useState } from "react";
import type { ProjectDetail } from "../../api";
import { Fold } from "../../ui/Fold";
import { Icon } from "../../ui/Icon";
import { uploadedLine } from "./AssessmentView";
import "./assessment.css";

const FILENAME = "vettora-assessment-prompt.md";
const LOAD_FAILED = "The prompt could not be loaded. Try again.";
const AIS = ["ChatGPT", "Claude", "Gemini"];

// The prompt is about 45 KB, so it is its own chunk, fetched when the guide is first opened.
let prompt: Promise<string> | undefined;
const loadPrompt = (): Promise<string> => {
  prompt ??= import("../../../../../assessment-generator-prompt.md?raw").then(
    (m) => m.default,
    (e: unknown) => {
      prompt = undefined;
      throw e;
    },
  );
  return prompt;
};

const sizeLabel = (text: string) => `${text.split("\n").length} lines · ${(new Blob([text]).size / 1024).toFixed(0)} KB`;

/**
 * How to make an assessment file with an AI chat: download the prompt, drop it into the chat, upload the file it
 * makes in the box below. Step 3 shows the file uploaded so far, with who uploaded it and when.
 */
export function AssessmentGuide({ project }: { project: Pick<ProjectDetail, "fileName" | "uploadedAt" | "uploadedBy"> }) {
  const [viewing, setViewing] = useState(false);
  const [text, setText] = useState<string>();
  const [error, setError] = useState<string>();

  const toggle = (open: boolean) => {
    if (!open) return;
    setError(undefined);
    if (text === undefined) loadPrompt().then(setText, () => setError(LOAD_FAILED));
  };
  const download = async () => {
    setError(undefined);
    try {
      const url = URL.createObjectURL(new Blob([await loadPrompt()], { type: "text/markdown" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = FILENAME;
      document.body.append(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError(LOAD_FAILED);
    }
  };
  const toUpload = () => {
    const zone = document.getElementById("upload-assessment");
    zone?.scrollIntoView?.({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    zone?.querySelector("button")?.focus({ preventScroll: true });
  };

  return (
    <Fold
      id="aiguide"
      title="Create your assessment with AI"
      summary="Three steps, about 10 minutes. Vettora checks the file when you upload it."
      icon={
        <ThemeIcon size={40} radius="md" variant="gradient" gradient={{ from: "#7a35f0", to: "#087cfa", deg: 135 }}>
          <Icon name="auto_awesome" size={20} />
        </ThemeIcon>
      }
      onToggle={toggle}
    >
      <SimpleGrid component="ol" cols={{ base: 1, md: 3 }} spacing="md" className="ag-steps">
        <Paper component="li" className="ag-step" p="lg">
          <StepNumber n={1} />
          <Text component="b" fw={500} data-testid="guide-step-title">Download the prompt</Text>
          <Text size="sm" c="dimmed">It tells the AI how to write a Vettora test.</Text>
          <FileRow icon="picture_as_pdf" name={FILENAME}>{text !== undefined ? sizeLabel(text) : "Assessment generator prompt"}</FileRow>
          <Group gap="xs" wrap="nowrap">
            <Button flex={1} leftSection={<Icon name="download" size={18} />} onClick={() => void download()}>
              Download
            </Button>
            <Button variant="default" aria-expanded={viewing} aria-controls="aiprompt" leftSection={<Icon name="visibility" size={18} />} onClick={() => setViewing(!viewing)}>
              {viewing ? "Hide" : "View"}
            </Button>
          </Group>
        </Paper>
        <Paper component="li" className="ag-step" p="lg">
          <StepNumber n={2} />
          <Text component="b" fw={500} data-testid="guide-step-title">Drop it into your AI chat</Text>
          <Text size="sm" c="dimmed">Attach the file to a new chat in your favourite AI and answer its questions: the role, the skills, the time.</Text>
          <Group component="ul" aria-label="For example" gap={6} p={0} m={0} className="ag-list">
            {AIS.map((ai) => (
              <li key={ai}>
                <Badge variant="outline" color="gray" tt="none">{ai}</Badge>
              </li>
            ))}
          </Group>
          <Alert color="yellow" role="note" icon={<Icon name="lightbulb" size={18} />}>
            <Text component="span" fw={500}>Tip:</Text> ChatGPT handles charts and drawings best in the chat.
          </Alert>
        </Paper>
        <Paper component="li" className="ag-step" p="lg">
          <StepNumber n={3} />
          <Text component="b" fw={500} data-testid="guide-step-title">Upload the file it makes</Text>
          <Text size="sm" c="dimmed">Download the file the AI gives you and drop it in the box below.</Text>
          {project.fileName && project.uploadedAt !== null && (
            <FileRow icon="file_check" name={project.fileName}>{uploadedLine(project)}</FileRow>
          )}
          <Button variant="subtle" size="compact-md" mt="auto" style={{ alignSelf: "flex-start" }} leftSection={<Icon name="arrow_downward" size={16} />} onClick={toUpload}>
            Upload below
          </Button>
        </Paper>
      </SimpleGrid>

      {viewing && (
        <Code block id="aiprompt" tabIndex={0} mt="md" p="lg" className="ag-prompt">
          {text ?? "Loading…"}
        </Code>
      )}
      {error && <Alert color="red" role="alert" mt="md">{error}</Alert>}
      <Text size="sm" c="dimmed" mt="md">Review every question before you use the test for hiring.</Text>
    </Fold>
  );
}

const StepNumber = ({ n }: { n: number }) => (
  <ThemeIcon radius="xl" size={32} fw={500}>{n}</ThemeIcon>
);

/** A bordered row with an icon, a file name and a small line under it. */
function FileRow({ icon, name, children }: { icon: "picture_as_pdf" | "file_check"; name: string; children: string }) {
  return (
    <Paper p="xs">
      <Group gap="sm" wrap="nowrap">
        <ThemeIcon variant="light" size={32} radius="sm">
          <Icon name={icon} size={18} />
        </ThemeIcon>
        <Box miw={0} flex={1}>
          <Text ff="monospace" fz={12.5} fw={500} truncate>{name}</Text>
          <Text size="xs" c="dimmed">{children}</Text>
        </Box>
      </Group>
    </Paper>
  );
}
