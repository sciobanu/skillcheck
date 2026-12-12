import { Accordion, Alert, Badge, Box, Button, Checkbox, Group, List, Paper, Radio, Stack, Table, Text, TextInput, ThemeIcon, Title } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { dayOf, isDateField } from "@skillcheck/engine";
import { ApiError, beginAttempt, type TakeView } from "../../api";
import { Hero } from "./Hero";
import { minutes, plural } from "./format";
import { markStarted } from "./activity";
import { forgetStored } from "./useAttempt";
import { CandidateIcon as Icon, type CandidateIconName as IconName } from "../../ui/CandidateIcon";
import { PoweredBy } from "../../ui/PoweredBy";
import { Waiting } from "./Waiting";

const PRACTICE = {
  title: "Practice: which of these is a day of the week?",
  options: ["January", "Monday", "Winter", "Midnight"],
  correct: "Monday",
};

// Touch targets on candidate pages are at least 44 px (the theme's md inputs are 42 px).
const TOUCH_INPUT = { input: { minHeight: 44 } };
// The whole label row is clickable and at least 44 px high.
const TOUCH_CHECKBOX = { body: { alignItems: "center" }, label: { fontSize: 15, minHeight: 44, display: "flex", alignItems: "center" } };

/** `preview` runs the intro for an admin: Begin needs no consent and calls this instead of the server. */
type Props = { token: string; take: TakeView & { intro: NonNullable<TakeView["intro"]> }; preview?: (fields: string[]) => void };

export function Intro({ token, take, preview }: Props) {
  const { intro, workspaceName, candidateName, welcome, privacyNotice, timeFactor, logoUrl } = take;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [values, setValues] = useState(() =>
    intro.candidateFields.map((f) => (isDateField(f.title) ? dayOf(Date.now()) : /\bname\b/i.test(f.title) ? candidateName : "")),
  );
  const [consent, setConsent] = useState(false);
  const [practice, setPractice] = useState<string | null>(null);
  const [consentError, setConsentError] = useState("");
  // Begin starts the timer before the test page opens: fetch its chunk now, while the candidate reads. A failure here
  // is left to the route (and its error boundary) to report.
  useEffect(() => {
    if (!preview) void import("./TestPage").catch(() => {});
  }, [preview]);

  const begin = useMutation({
    mutationFn: () => beginAttempt(token, { fields: values, consent: true }),
    onSuccess: () => {
      forgetStored(token); // a retake on this link never shows or sends the earlier attempt's answers
      markStarted(token); // its test page is the first opening, not a reopen
      qc.removeQueries({ queryKey: ["take", token] });
      navigate(`/a/${encodeURIComponent(token)}/test`);
    },
    onError: (err) => {
      // Already started (or no longer available): the fresh view decides where the candidate goes.
      if (err instanceof ApiError && err.status === 409) void qc.invalidateQueries({ queryKey: ["take", token] });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (preview) return preview(values);
    if (!consent) {
      setConsentError("Tick the box to agree before you begin.");
      return;
    }
    setConsentError("");
    begin.mutate();
  };

  const total = intro.sections.reduce((n, s) => n + s.questionCount, 0);
  const allowed = minutes(intro.totalTimeMinutes, timeFactor);
  const extra = Math.round((timeFactor - 1) * 100);

  return (
    <>
      <Hero company={workspaceName} logoUrl={logoUrl}>
        <h1>{intro.title}</h1>
        {intro.description && <p className="pre">{intro.description}</p>}
        <Group gap={8} mt={20}>
          <Fact icon="timer">{allowed}</Fact>
          <Fact icon="format_list_numbered">{plural(total, "question")}</Fact>
          <Fact icon="view_agenda">{plural(intro.sections.length, "section")}</Fact>
        </Group>
      </Hero>
      <Stack component="main" className="take-main" maw={760} mx="auto" px={16} pb={48} gap={20}>
        {welcome && (
          <Paper p={20}>
            <div className="take-welcome">{welcome}</div>
          </Paper>
        )}
        <Paper p={28}>
          <Title order={2} mb={18}>
            Before you start
          </Title>
          <List spacing={14} listStyleType="none" classNames={{ itemWrapper: "take-rule", itemIcon: "take-rule-icon" }}>
            <Rule icon="timer">
              You have <b>{allowed}</b>
              {` in total${extra > 0 ? `, including ${extra}% extra time` : ""}. The timer starts when you press Begin and keeps running if you close this page.`}
            </Rule>
            {intro.sections.some((s) => s.timeLimitMinutes) && (
              <Rule icon="hourglass_bottom">
                Each section has its own time. When it runs out, the next section starts on its own. You'll get a warning shortly before.
              </Rule>
            )}
            <Rule icon="block">
              You can't go back to a section after you leave it. Within a section, use the numbers at the top to jump between questions and the flag to mark one to come back to.
            </Rule>
            <Rule icon="visibility">
              Stay on this page while you work: leaving it, copying and pasting are recorded and shared with the hiring team.
            </Rule>
            <Rule icon="keyboard">
              Tip: after clicking a question, press 1–9 to choose an option. The text-size button makes the text larger.
            </Rule>
            <Rule icon="send">When the total time runs out, your answers are submitted automatically.</Rule>
            <Rule icon="wifi_off">
              If your connection drops, keep going: your answers are kept on this device and sent when you're back online. Answers that reach us more than a minute after a time limit can't count.
            </Rule>
          </List>
          <Table mt={24} highlightOnHover={false} className="take-sections">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w="60%">Section</Table.Th>
                <Table.Th w="20%" ta="right">
                  Questions
                </Table.Th>
                <Table.Th w="20%" ta="right">
                  Time
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {intro.sections.map((s, i) => (
                <Table.Tr key={i}>
                  <Table.Td>{s.title}</Table.Td>
                  <Table.Td ta="right">{s.questionCount}</Table.Td>
                  <Table.Td ta="right" style={{ whiteSpace: "nowrap" }}>
                    {s.timeLimitMinutes ? minutes(s.timeLimitMinutes, timeFactor) : "—"}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>

        {take.state === "waiting" ? (
          <Waiting token={token} opensAt={take.opensAt} serverNow={take.now} />
        ) : (
          <>
            <Paper p={28}>
              <Radio.Group
                value={practice}
                onChange={setPractice}
                label={
                  <Group component="span" gap={12} wrap="nowrap" fz={17} fw={600}>
                    <ThemeIcon variant="light" radius="xl" size={36} aria-hidden>
                      <Icon name="school" size={20} />
                    </ThemeIcon>
                    <span className="pre">{PRACTICE.title}</span>
                  </Group>
                }
                description="Not timed and not scored: just try how answering works."
                styles={{ description: { fontSize: 14, margin: "8px 0 12px" } }}
              >
                <div className="take-answers">
                  {PRACTICE.options.map((o) => (
                    <Radio.Card key={o} value={o} p="14px 16px">
                      <Group gap={12} wrap="nowrap">
                        <Radio.Indicator />
                        <Text fz={15}>{o}</Text>
                      </Group>
                    </Radio.Card>
                  ))}
                </div>
              </Radio.Group>
              <div role="status">
                {practice !== null &&
                  (practice === PRACTICE.correct ? (
                    <Alert color="green" mt={12} role="presentation" icon={<Icon name="check" size={18} />}>
                      Correct.
                    </Alert>
                  ) : (
                    <Alert color="red" mt={12} role="presentation" icon={<Icon name="cancel" size={18} />}>
                      {`Not quite: the answer is ${PRACTICE.correct}.`}
                    </Alert>
                  ))}
              </div>
            </Paper>

            <Paper component="form" p={28} onSubmit={submit}>
              <Stack gap={18}>
                <Title order={2}>Your details</Title>
                {intro.candidateFields.map((f, i) =>
                  // Date fields aren't asked: the day the candidate begins is recorded instead.
                  isDateField(f.title) ? null : (
                    <TextInput
                      key={i}
                      label={f.title}
                      withAsterisk={f.required}
                      aria-required={f.required ? true : undefined}
                      maxLength={200}
                      styles={TOUCH_INPUT}
                      value={values[i] ?? ""}
                      onChange={(e) => {
                        const v = e.currentTarget.value;
                        setValues((all) => all.map((x, j) => (j === i ? v : x)));
                      }}
                    />
                  ),
                )}
                <Accordion variant="contained" styles={{ control: { minHeight: 44 } }}>
                  <Accordion.Item value="privacy">
                    <Accordion.Control>Read the privacy notice</Accordion.Control>
                    <Accordion.Panel>
                      <Text size="sm" c="dimmed" className="pre">
                        {privacyNotice}
                      </Text>
                    </Accordion.Panel>
                  </Accordion.Item>
                </Accordion>
                <Checkbox
                  checked={consent}
                  onChange={(e) => setConsent(e.currentTarget.checked)}
                  label="I have read the privacy notice and I agree to take this assessment under these conditions."
                  styles={TOUCH_CHECKBOX}
                />
                {(consentError || begin.error?.message) && (
                  <Alert color="red" role="alert">
                    {consentError || begin.error?.message}
                  </Alert>
                )}
                <Group justify="flex-end">
                  <Button type="submit" size="lg" rightSection={<Icon name="play_arrow" size={20} />} loading={begin.isPending}>
                    Begin assessment
                  </Button>
                </Group>
              </Stack>
            </Paper>
          </>
        )}
      </Stack>
      <PoweredBy />
    </>
  );
}

/** A fact under the hero title: a white pill with a brand-coloured icon. */
function Fact({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <Badge
      variant="white"
      color="dark"
      size="lg"
      fw={600}
      leftSection={
        <Box component="span" display="flex" c="var(--mantine-primary-color-filled)">
          <Icon name={icon} size={15} />
        </Box>
      }
    >
      {children}
    </Badge>
  );
}

/** One "Before you start" rule with its icon. */
function Rule({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <List.Item
      fz={15}
      icon={
        <ThemeIcon variant="light" radius="xl" size={36} aria-hidden>
          <Icon name={icon} size={18} />
        </ThemeIcon>
      }
    >
      <Box component="span" display="block" pt={7}>
        {children}
      </Box>
    </List.Item>
  );
}
