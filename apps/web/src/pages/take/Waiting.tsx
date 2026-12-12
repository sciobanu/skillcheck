import { Button, Group, Paper, Progress, Stack, Text, Title } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { CandidateIcon as Icon } from "../../ui/CandidateIcon";
import "./take.css";

/** After the countdown, the page asks this many times, a minute apart, whether it has opened. */
export const MAX_CHECKS = 10;
const CHECK_MS = 60 * 1000;

const pad = (n: number) => String(n).padStart(2, "0");
const reload = () => window.location.reload();

function RefreshButton() {
  return (
    <Button size="lg" leftSection={<Icon name="rotate_ccw" size={20} />} onClick={reload}>
      Refresh
    </Button>
  );
}

function WaitCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper p={24}>
      <Stack align="center" ta="center" gap={12}>
        <Title order={2}>{title}</Title>
        {children}
      </Stack>
    </Paper>
  );
}

/**
 * Shown instead of the practice question, the details and Begin until the assessment opens. A set time counts down
 * on the server's clock, then checks every minute, at most 10 times; a manual start only asks for a refresh.
 * Nothing is recorded while waiting.
 */
export function Waiting({ token, opensAt, serverNow }: { token: string; opensAt: number | null; serverNow: number }) {
  if (opensAt === null) {
    return (
      <WaitCard title="The hiring team will start your assessment">
        <Text maw={520}>
          It isn't open yet. When the hiring team tells you it has started, refresh this page. The practice question, your
          details and the Begin button then appear here.
        </Text>
        <RefreshButton />
      </WaitCard>
    );
  }
  return <Countdown token={token} opensAt={opensAt} serverNow={serverNow} />;
}

function Countdown({ token, opensAt, serverNow }: { token: string; opensAt: number; serverNow: number }) {
  const qc = useQueryClient();
  // How far the server's clock is ahead of this device's, measured once when the page loads.
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  const [checks, setChecks] = useState(0);
  const [lastCheck, setLastCheck] = useState<number | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() + skew), 1000);
    return () => window.clearInterval(id);
  }, [skew]);

  const left = opensAt - now;
  const due = left <= 0 && checks < MAX_CHECKS && (lastCheck === null || now - lastCheck >= CHECK_MS);
  useEffect(() => {
    if (!due) return;
    setChecks((c) => c + 1);
    setLastCheck(now);
    // A fresh view: once it says "available" the page shows the practice question, the details and Begin.
    void qc.refetchQueries({ queryKey: ["take", token] });
  }, [due, now, qc, token]);

  if (left > 0) {
    const s = Math.ceil(left / 1000);
    const parts = [
      { n: Math.floor(s / 86400), label: "days" },
      { n: Math.floor((s % 86400) / 3600), label: "hours" },
      { n: Math.floor((s % 3600) / 60), label: "minutes" },
      { n: s % 60, label: "seconds" },
    ];
    const when = new Date(opensAt).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    return (
      <WaitCard title="The assessment opens in">
        <Text fw={600}>
          {when}{" "}
          <Text span c="dimmed" fw={400}>
            (your time)
          </Text>
        </Text>
        <Group justify="center" gap={12} role="timer" aria-live="off">
          {parts.map((p) => (
            <Paper key={p.label} radius="md" className="take-tile">
              <b>{pad(p.n)}</b>
              <span>{p.label}</span>
            </Paper>
          ))}
        </Group>
        <Text c="dimmed" maw={520}>
          Keep this page open, or come back to the same link then. The practice question, your details and the Begin button
          appear when it opens.
        </Text>
      </WaitCard>
    );
  }

  if (checks >= MAX_CHECKS && lastCheck !== null && now - lastCheck >= CHECK_MS / 6) {
    return (
      <WaitCard title="It hasn't opened yet">
        <Text maw={520}>
          We stopped checking after 10 minutes. Refresh the page in a few minutes. If it still doesn't open, contact the
          hiring team.
        </Text>
        <RefreshButton />
      </WaitCard>
    );
  }

  const next = Math.max(0, Math.ceil((CHECK_MS - (now - (lastCheck ?? now))) / 1000));
  return (
    <WaitCard title="Opening the assessment…">
      <Text c="dimmed">
        We check every minute. Next check in {Math.floor(next / 60)}:{pad(next % 60)}
      </Text>
      <Progress w={320} maw="100%" value={(checks / MAX_CHECKS) * 100} aria-hidden="true" />
      <Text size="sm" c="dimmed">
        Check {Math.max(1, checks)} of {MAX_CHECKS}
      </Text>
    </WaitCard>
  );
}
