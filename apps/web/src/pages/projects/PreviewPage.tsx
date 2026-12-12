import { Button, Group, List, Paper, Stack, Text } from "@mantine/core";
import { publicIntro } from "@skillcheck/engine";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getProject } from "../../api";
import { useMe } from "../../shell/useMe";
import { BrandScope } from "../../theme/BrandScope";
import { StateCard, StateError, StateLoading } from "../../ui/StateCard";
import { Hero } from "../take/Hero";
import { Intro } from "../take/Intro";
import { dur } from "../take/format";
import { localDriver, type LocalAttempt } from "../take/localDriver";
import { TestPage, TOUCH_BUTTON } from "../take/TestPage";
import { Icon } from "../../ui/Icon";

const RESULT_TEXT = {
  ok: "Meets the thresholds",
  warn: "Has warnings",
  fail: "Below the thresholds",
  none: "No thresholds are set in the file",
};

/** What the admin sees as a candidate: the intro, the test and the end, run in memory. Nothing is sent or saved. */
export function PreviewPage() {
  const me = useMe().data;
  const workspace = me?.workspaces.find((w) => w.id === me.currentWorkspaceId);
  return (
    <BrandScope brand={workspace?.brandColor}>
      <PreviewBody />
    </BrandScope>
  );
}

function PreviewBody() {
  const { projectId = "" } = useParams();
  const project = useQuery({ queryKey: ["project", projectId], queryFn: () => getProject(projectId) });
  const me = useMe().data;
  const workspace = me?.workspaces.find((w) => w.id === me.currentWorkspaceId);
  const company = workspace?.name ?? "";
  const logoUrl = workspace?.logoUrl ?? null;
  const [attempt, setAttempt] = useState<LocalAttempt | null>(null);
  // Skipping changes the attempt behind the test page's back: a new key makes it load the attempt again.
  const [round, setRound] = useState(0);
  // The bar follows the attempt (the last section, the end), which the test page moves on by itself.
  const [, setTick] = useState(0);
  const file = project.data?.assessment ?? null;
  const intro = useMemo(() => (file ? publicIntro(file) : null), [file]);
  const back = `/app/projects/${encodeURIComponent(projectId)}`;

  const bar = (
    <Group className="pv-bar" role="region" aria-label="Preview" gap={8} wrap="nowrap">
      <Icon name="visibility" size={20} />
      <span className="pv-bar-text">Preview. You see what candidates see. Nothing is saved.</span>
      {attempt && !attempt.outcome() && (
        <Button
          variant="subtle"
          style={TOUCH_BUTTON}
          className="pv-btn"
          onClick={() => {
            attempt.skip();
            setRound(round + 1);
          }}
        >
          {attempt.isLast() ? "Finish now" : "Skip to next section"}
        </Button>
      )}
      <Button component={Link} to={back} variant="subtle" style={TOUCH_BUTTON} className="pv-btn">
        Exit preview
      </Button>
    </Group>
  );

  let body;
  if (project.isError) {
    body = (
      <StateCard title="Preview">
        <StateError message={project.error.message} />
      </StateCard>
    );
  } else if (!project.data) {
    body = (
      <StateCard title="Preview">
        <StateLoading text="Loading…" />
      </StateCard>
    );
  } else if (!file || !intro) {
    body = (
      <StateCard title="Preview">
        <p>Upload an assessment file to preview this project.</p>
      </StateCard>
    );
  } else if (!attempt) {
    body = (
      <Intro
        token=""
        take={{
          workspaceName: company,
          projectName: project.data.name,
          candidateName: "",
          state: "available",
          welcome: project.data.welcome,
          privacyNotice: workspace?.privacyNotice ?? "",
          brandColor: workspace?.brandColor ?? "",
          logoUrl,
          timeFactor: 1,
          intro,
          opensAt: null,
          now: Date.now(),
          submittedAt: null,
          autoSubmitted: false,
          startedAt: null,
        }}
        preview={() => setAttempt(localDriver(file, () => setTick((n) => n + 1)))}
      />
    );
  } else {
    const done = () => {
      const o = attempt.outcome();
      return (
        <>
          <Hero company={company} logoUrl={logoUrl}>
            <h1>Preview result</h1>
            <p>This is what the hiring team would see. The candidate sees only a thank-you page.</p>
          </Hero>
          <Stack component="main" className="take-main" maw={760} mx="auto" px={16} pb={48}>
            <Paper p={28}>
              <Text fz={40} fw={700} lh={1.2} mb={8}>
                {o ? `${o.grade.total} / ${o.grade.max}` : ""}
              </Text>
              <Text mb={4}>{`Time used: ${dur(o?.usedMs ?? 0)}`}</Text>
              <Text>{`Result: ${RESULT_TEXT[o?.grade.result ?? "none"]}`}</Text>
              {o?.grade.checks.length ? (
                <List mt={12} spacing={4}>
                  {o.grade.checks.map((c, i) => (
                    <List.Item key={i}>{c.text}</List.Item>
                  ))}
                </List>
              ) : null}
              <Group justify="flex-end" gap={10} mt={24}>
                <Button variant="default" style={TOUCH_BUTTON} onClick={() => setAttempt(null)}>
                  Preview again
                </Button>
                <Button component={Link} to={back} style={TOUCH_BUTTON}>
                  Back to project
                </Button>
              </Group>
            </Paper>
          </Stack>
        </>
      );
    };
    body = <TestPage key={round} driver={attempt} done={done} logoUrl={logoUrl} />;
  }

  return (
    <div className="pv-page">
      {bar}
      {body}
    </div>
  );
}
