import { preformatted } from "@skillcheck/engine";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Checkbox,
  Code,
  Group,
  Indicator,
  Kbd,
  Loader,
  LoadingOverlay,
  Paper,
  Progress,
  Radio,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from "@mantine/core";
import { useParams } from "react-router-dom";
import { getTake, type AttemptView } from "../../api";
import { BrandScope } from "../../theme/BrandScope";
import { Dialog } from "../../ui/Dialog";
import { StateCard, StateError, StateLoading } from "../../ui/StateCard";
import { reopenKeyFor, useActivity } from "./activity";
import { clock, plural } from "./format";
import { ThankYou } from "./ThankYou";
import { serverDriver, useAttempt, type AttemptDriver } from "./useAttempt";
import { CandidateIcon as Icon } from "../../ui/CandidateIcon";
import { Figure } from "../../ui/Figure";
import { PoweredBy } from "../../ui/PoweredBy";
import { Toast } from "../../ui/Toast";
import "./test.css";

const LARGE_KEY = "vettora-large-text";
// An answer's radio or checkbox without its own label: the whole answer card is its label.
const BARE_CHOICE = { labelWrapper: { display: "none" } };
/** Buttons on candidate pages are at least 44 px high (the theme default is 42 px). */
export const TOUCH_BUTTON = { minHeight: 44 };

/**
 * The candidate's test. Without props it runs the attempt of the link in the URL against the server;
 * the admin preview passes its own driver, end screen and the workspace's logo.
 */
export function TestPage({
  driver,
  done,
  logoUrl = null,
}: {
  driver?: AttemptDriver;
  done?: (view: AttemptView) => ReactNode;
  logoUrl?: string | null;
}) {
  if (driver && done) return <Test driver={driver} done={done} logoUrl={logoUrl} />;
  return <ServerTest />;
}

function ServerTest() {
  const { token = "" } = useParams();
  const driver = useMemo(() => serverDriver(token), [token]);
  const take = useQuery({ queryKey: ["take", token], queryFn: () => getTake(token), retry: false });
  // Read during this render: the query only re-renders for the fields read here, and `done` runs in the child's render.
  const failed = take.isError;
  const done = (v: AttemptView) =>
    take.data ? (
      <ThankYou
        company={take.data.workspaceName}
        logoUrl={take.data.logoUrl}
        candidateName={take.data.candidateName}
        autoSubmitted={v.autoSubmitted}
      />
    ) : (
      <StateCard title="Assessment">
        {failed ? <p>Your answers were submitted. You can close this page.</p> : <StateLoading text="Loading…" />}
      </StateCard>
    );
  return (
    <BrandScope brand={take.data?.brandColor}>
      <Test driver={driver} done={done} logoUrl={take.data?.logoUrl ?? null} reopenKey={reopenKeyFor(token)} />
    </BrandScope>
  );
}

function useLargeText() {
  const [large, setLarge] = useState(() => {
    try {
      return localStorage.getItem(LARGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    document.documentElement.classList.toggle("lg", large);
    try {
      localStorage.setItem(LARGE_KEY, large ? "1" : "0");
    } catch {
      // Not remembered on this device.
    }
  }, [large]);
  useEffect(() => () => document.documentElement.classList.remove("lg"), []);
  return [large, setLarge] as const;
}

function Test({
  driver,
  done,
  logoUrl,
  reopenKey = null,
}: {
  driver: AttemptDriver;
  done: (view: AttemptView) => ReactNode;
  logoUrl: string | null;
  /** Set for a candidate's own attempt: opening its test page again is recorded as a reopen. */
  reopenKey?: string | null;
}) {
  const [toast, setToast] = useState<{ text: string; at: number } | null>(null);
  const notify = useCallback((text: string) => setToast({ text, at: Date.now() }), []);
  const a = useAttempt(driver, notify);
  useActivity(a.view?.status === "in_progress", driver.events, a.serverNow, reopenKey);
  const [large, setLarge] = useLargeText();
  const [confirm, setConfirm] = useState<{ last: boolean; text: string } | null>(null);
  // While the answers are sent, the page is covered and can't be used, so the button can't be pressed twice.
  const [busy, setBusy] = useState<"submit" | "next" | null>(null);
  // Time can move the attempt on while the confirm is open: the question no longer applies.
  useEffect(() => setConfirm(null), [a.view?.sectionIndex, a.view?.status]);

  const lateBar = a.late && (
    <Alert color="yellow" role="status">
      {a.late}
    </Alert>
  );

  if (a.error) {
    return (
      <StateCard title="Assessment">
        <StateError message={a.error} />
      </StateCard>
    );
  }
  if (!a.view) {
    return (
      <StateCard title="Assessment">
        <StateLoading text="Loading your test…" />
      </StateCard>
    );
  }
  if (a.view.status === "submitted" || !a.view.section) {
    return (
      <>
        {done(a.view)}
        {lateBar && (
          <Box component="main" maw={760} mx="auto" px={16}>
            {lateBar}
          </Box>
        )}
        <Toast message={toast} />
      </>
    );
  }

  const s = a.view.section;
  const last = s.index === s.count - 1;
  const isAnswered = (id: string) => (a.answers[id] ?? []).length > 0;
  const answered = s.questions.filter((q) => isAnswered(q.id)).length;
  const flagged = s.questions.filter((q) => a.flags.includes(q.id)).length;
  const low = (ms: number) => ms < 60_000 || undefined;

  const ask = () => {
    const miss = s.questions.length - answered;
    const text = [
      miss ? `${plural(miss, "question")} in this section ${miss === 1 ? "is" : "are"} not answered.` : "",
      flagged ? `${plural(flagged, "question")} ${flagged === 1 ? "is" : "are"} flagged to come back to.` : "",
      last ? "You can't change your answers after you submit." : "You can't come back to this section.",
    ]
      .filter(Boolean)
      .join(" ");
    setConfirm({ last, text });
  };
  const go = async () => {
    const c = confirm;
    setConfirm(null);
    if (!c || busy) return;
    setBusy(c.last ? "submit" : "next");
    try {
      await (c.last ? a.submit() : a.next());
    } finally {
      setBusy(null);
    }
    document.documentElement.scrollTop = 0;
  };

  const goTo = (i: number) => {
    const q = document.getElementById(`q-${i}`);
    q?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    q?.querySelector("input")?.focus({ preventScroll: true });
  };

  // A click anywhere in a card that leaves the focus outside it (text, code, Safari's unfocused options) focuses
  // the card, so keys 1–9 choose its options.
  const onCardClick = (e: MouseEvent<HTMLFieldSetElement>) => {
    if (!e.currentTarget.contains(document.activeElement)) e.currentTarget.focus({ preventScroll: true });
  };

  const onKey = (e: KeyboardEvent<HTMLFieldSetElement>) => {
    if (!/^[1-9]$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
    const input = e.currentTarget.querySelectorAll("input")[Number(e.key) - 1];
    if (!input) return;
    e.preventDefault();
    input.click();
    input.focus();
  };

  return (
    <div className="test-page" aria-busy={busy !== null}>
      <LoadingOverlay
        visible={busy !== null}
        pos="fixed"
        zIndex={50}
        overlayProps={{ blur: 2, color: "var(--mantine-color-gray-9)", backgroundOpacity: 0.55 }}
        loaderProps={{
          children: (
            <Paper
              role="status"
              aria-live="assertive"
              radius="lg"
              withBorder={false}
              bg="light-dark(var(--mantine-color-white), var(--mantine-color-dark-6))"
              px={32}
              py={28}
              maw="calc(100vw - 32px)"
              style={{ boxShadow: "0 20px 50px rgb(0 0 0 / 0.25)" }}
            >
              <Stack align="center" gap={10} ta="center">
                <Loader size="lg" />
                <Text fz={18} fw={600} mt={6}>
                  {busy === "submit" ? "Submitting your answers…" : "Opening the next section…"}
                </Text>
                <Text size="sm" c="dimmed">
                  Please wait and don't close this page.
                </Text>
              </Stack>
            </Paper>
          ),
        }}
      />
      {/* While the answers are sent the page under the overlay can't be used: inert takes it out of focus and clicks. */}
      <div data-testid="test-body" inert={!!busy} style={{ display: "contents" }}>
        <header className="test-bar">
          <div className="test-bar-in">
            {logoUrl && (
              <span className="test-logo">
                <img src={logoUrl} alt="" />
              </span>
            )}
            <div className="test-title">
              <small>{`Section ${s.index + 1} of ${s.count}`}</small>
              <b>{s.title}</b>
            </div>
            <ActionIcon
              variant="subtle"
              color="gray"
              size={40}
              className="test-hit"
              aria-pressed={large}
              title="Larger text"
              aria-label="Larger text"
              onClick={() => setLarge(!large)}
            >
              <Icon name="format_size" size={20} />
            </ActionIcon>
            {a.left && (
              <div className="test-timers">
                {s.timeLimitMinutes !== undefined && (
                  <div className="test-timer" data-low={low(a.left.section)} role="timer" aria-label="Section time left">
                    <small>Section</small>
                    <b>{clock(a.left.section)}</b>
                  </div>
                )}
                <div className="test-timer" data-main data-low={low(a.left.total)} role="timer" aria-label="Time left">
                  <small>Time left</small>
                  <b>{clock(a.left.total)}</b>
                </div>
              </div>
            )}
          </div>
          <nav className="test-nav" aria-label="Questions in this section">
            {s.questions.map((q, i) => {
              const done = isAnswered(q.id);
              const flag = a.flags.includes(q.id);
              return (
                <Indicator key={q.id} disabled={!flag} color="var(--ter)" size={11} offset={3} withBorder>
                  <ActionIcon
                    variant={done ? "filled" : "default"}
                    radius="xl"
                    size={38}
                    fz={14}
                    fw={600}
                    className="test-hit"
                    data-answered={done || undefined}
                    data-flagged={flag || undefined}
                    aria-label={`Question ${i + 1}${done ? ", answered" : ""}${flag ? ", flagged" : ""}`}
                    onClick={() => goTo(i)}
                  >
                    {i + 1}
                  </ActionIcon>
                </Indicator>
              );
            })}
          </nav>
          <Progress value={(answered / Math.max(1, s.questions.length)) * 100} size={4} radius={0} aria-hidden="true" />
        </header>
        <Stack component="main" maw={760} mx="auto" px={16} pt={16} gap={16}>
          {a.offline && (
            <Alert color="yellow" role="status">
              You're offline. Your latest answers are not saved yet.
            </Alert>
          )}
          {lateBar}
          <div className="test-steps" aria-label="Sections">
            {Array.from({ length: s.count }, (_, i) => (
              <span
                key={i}
                data-state={i < s.index ? "done" : i === s.index ? "current" : undefined}
                aria-current={i === s.index ? "step" : undefined}
              >
                {i + 1}
              </span>
            ))}
          </div>
          <Title order={1} fz={32} lh={1.2}>
            {s.title}
          </Title>
          {s.description && (
            <Text c="dimmed" fz={15} className="pre">
              {s.description}
            </Text>
          )}
          <Text c="dimmed" fz={14} fw={600}>
            {plural(s.questions.length, "question")}
          </Text>
          <Stack component="form" gap={16} onSubmit={(e) => e.preventDefault()}>
            {s.questions.map((q, i) => {
              const given = a.answers[q.id] ?? [];
              const checkbox = q.type === "CHECKBOX";
              const choose = (o: string, checked: boolean) =>
                a.answer(q.id, checkbox ? q.options.filter((x) => (x === o ? checked : given.includes(x))) : [o]);
              const Choice = checkbox ? Checkbox : Radio;
              return (
                <Paper
                  key={q.id}
                  component="fieldset"
                  p={{ base: 16, xs: 24 }}
                  className="test-q"
                  id={`q-${i}`}
                  tabIndex={-1}
                  onClick={onCardClick}
                  onKeyDown={onKey}
                  onFocus={() => a.focus(q.id)}
                >
                  <legend>
                    <ThemeIcon variant="light" color="gray" radius="xl" size={32} fz={14} fw={600}>
                      {i + 1}
                    </ThemeIcon>
                    <span className="pre">
                      {q.title}
                      {q.required && (
                        <span className="test-req" aria-label="required">
                          *
                        </span>
                      )}
                    </span>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size={40}
                      className="test-hit test-flag"
                      aria-pressed={a.flags.includes(q.id)}
                      title="Flag to come back to"
                      aria-label={`Flag question ${i + 1}`}
                      onClick={() => a.toggleFlag(q.id)}
                    >
                      <Icon name="flag" size={20} />
                    </ActionIcon>
                  </legend>
                  {q.code && (
                    <Code block fz={14}>
                      {preformatted(q.code)}
                    </Code>
                  )}
                  {q.figure && <Figure figure={q.figure} />}
                  {checkbox && (
                    <Text size="sm" c="dimmed" mb={8}>
                      Select all that apply.
                    </Text>
                  )}
                  <Stack gap={8}>
                    {q.options.map((o, k) => (
                      // The card is the label of a real radio or checkbox: one tab stop per radio group and keys 1–9
                      // work as before.
                      <label key={o} className="test-opt">
                        <Choice
                          name={q.id}
                          value={o}
                          checked={given.includes(o)}
                          onChange={(e) => choose(o, e.currentTarget.checked)}
                          styles={BARE_CHOICE}
                        />
                        <span>{o}</span>
                        {k < 9 && (
                          <Kbd size="sm" aria-hidden="true">
                            {k + 1}
                          </Kbd>
                        )}
                      </label>
                    ))}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
          <Group justify="space-between" gap={12} pt={12}>
            <Text c="dimmed" fz={15}>
              {`${answered} of ${s.questions.length} answered${flagged ? ` · ${flagged} flagged` : ""}`}
            </Text>
            <Button size="lg" disabled={busy !== null} onClick={ask} rightSection={<Icon name={last ? "send" : "arrow_forward"} size={20} />}>
              {last ? "Submit assessment" : "Next section"}
            </Button>
          </Group>
        </Stack>
        <PoweredBy />
      </div>
      <Dialog
        open={confirm !== null}
        title={confirm?.last ? "Submit your answers?" : "Go to the next section?"}
        onClose={() => setConfirm(null)}
      >
        <Text>{confirm?.text}</Text>
        <Group justify="flex-end" gap={8} mt="lg">
          <Button variant="default" style={TOUCH_BUTTON} onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button style={TOUCH_BUTTON} onClick={() => void go()}>{confirm?.last ? "Submit" : "Next section"}</Button>
        </Group>
      </Dialog>
      <Toast message={toast} />
    </div>
  );
}
