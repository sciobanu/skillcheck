import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Icon } from "../../ui/Icon";

/** After the countdown, the page asks this many times, a minute apart, whether it has opened. */
export const MAX_CHECKS = 10;
const CHECK_MS = 60 * 1000;

const pad = (n: number) => String(n).padStart(2, "0");
const reload = () => window.location.reload();

function RefreshButton() {
  return (
    <div className="row center">
      <button className="btn filled" type="button" onClick={reload}>
        <Icon name="rotate_ccw" />Refresh
      </button>
    </div>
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
      <div className="card wt">
        <h2>The hiring team will start your assessment</h2>
        <p>
          It isn't open yet. When the hiring team tells you it has started, refresh this page. The practice question, your
          details and the Begin button then appear here.
        </p>
        <RefreshButton />
      </div>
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
      <div className="card wt">
        <h2>The assessment opens in</h2>
        <p className="wt-when">{when} <span className="muted">(your time)</span></p>
        <div className="wt-count" role="timer" aria-live="off">
          {parts.map((p) => (
            <div key={p.label}>
              <b>{pad(p.n)}</b>
              <span>{p.label}</span>
            </div>
          ))}
        </div>
        <p className="muted">
          Keep this page open, or come back to the same link then. The practice question, your details and the Begin button
          appear when it opens.
        </p>
      </div>
    );
  }

  if (checks >= MAX_CHECKS && lastCheck !== null && now - lastCheck >= CHECK_MS / 6) {
    return (
      <div className="card wt">
        <h2>It hasn't opened yet</h2>
        <p>
          We stopped checking after 10 minutes. Refresh the page in a few minutes. If it still doesn't open, contact the
          hiring team.
        </p>
        <RefreshButton />
      </div>
    );
  }

  const next = Math.max(0, Math.ceil((CHECK_MS - (now - (lastCheck ?? now))) / 1000));
  return (
    <div className="card wt">
      <h2>Opening the assessment…</h2>
      <p className="muted">
        We check every minute. Next check in {Math.floor(next / 60)}:{pad(next % 60)}
      </p>
      <div className="wt-bar" aria-hidden="true">
        <i style={{ width: `${(checks / MAX_CHECKS) * 100}%` }} />
      </div>
      <p className="small muted">Check {Math.max(1, checks)} of {MAX_CHECKS}</p>
    </div>
  );
}
