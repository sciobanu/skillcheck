import { preformatted } from "@skillcheck/engine";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { getTake, type AttemptView } from "../../api";
import { BrandScope } from "../../theme/BrandScope";
import { Dialog } from "../../ui/Dialog";
import { AuthCard, FormError } from "../AuthCard";
import { reopenKeyFor, useActivity } from "./activity";
import { clock, plural } from "./format";
import { ThankYou } from "./ThankYou";
import { serverDriver, useAttempt, type AttemptDriver } from "./useAttempt";
import { Icon } from "../../ui/Icon";
import { Figure } from "../../ui/Figure";
import { PoweredBy } from "../../ui/PoweredBy";
import { Toast } from "../../ui/Toast";

const LARGE_KEY = "vettora-large-text";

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
      <AuthCard title="Assessment">
        {failed ? <p>Your answers were submitted. You can close this page.</p> : <p role="status">Loading…</p>}
      </AuthCard>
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
    <p className="banner" role="status">
      {a.late}
    </p>
  );

  if (a.error) {
    return (
      <AuthCard title="Assessment">
        <FormError message={a.error} />
      </AuthCard>
    );
  }
  if (!a.view) {
    return (
      <AuthCard title="Assessment">
        <p role="status">Loading your test…</p>
      </AuthCard>
    );
  }
  if (a.view.status === "submitted" || !a.view.section) {
    return (
      <>
        {done(a.view)}
        {lateBar && <main className="page narrow">{lateBar}</main>}
        <Toast message={toast} />
      </>
    );
  }

  const s = a.view.section;
  const last = s.index === s.count - 1;
  const isAnswered = (id: string) => (a.answers[id] ?? []).length > 0;
  const answered = s.questions.filter((q) => isAnswered(q.id)).length;
  const flagged = s.questions.filter((q) => a.flags.includes(q.id)).length;
  const low = (ms: number) => (ms < 60_000 ? " low" : "");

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
    <div className="quiz" aria-busy={busy !== null}>
      {busy && (
        <div className="busy-ov" role="status" aria-live="assertive">
          <div className="busy-card">
            <span className="uc-spin m" aria-hidden="true" />
            <b>{busy === "submit" ? "Submitting your answers…" : "Opening the next section…"}</b>
            <span className="muted small">Please wait and don't close this page.</span>
          </div>
        </div>
      )}
      <div className="busy-under" inert={!!busy}>
      <header className="qbar">
        <div className="qbar-in">
          {logoUrl && (
            <span className="qlogo">
              <img src={logoUrl} alt="" />
            </span>
          )}
          <div className="qt">
            <small>{`Section ${s.index + 1} of ${s.count}`}</small>
            <b>{s.title}</b>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-pressed={large}
            title="Larger text"
            aria-label="Larger text"
            onClick={() => setLarge(!large)}
          >
            <Icon name="format_size" />
          </button>
          {a.left && (
            <div className="timers">
              {s.timeLimitMinutes !== undefined && (
                <div className={`tm${low(a.left.section)}`} role="timer" aria-label="Section time left">
                  <small>Section</small>
                  <b>{clock(a.left.section)}</b>
                </div>
              )}
              <div className={`tm main${low(a.left.total)}`} role="timer" aria-label="Time left">
                <small>Time left</small>
                <b>{clock(a.left.total)}</b>
              </div>
            </div>
          )}
        </div>
        <nav className="qnav" aria-label="Questions in this section">
          {s.questions.map((q, i) => (
            <button
              key={q.id}
              type="button"
              className={`qchip${isAnswered(q.id) ? " ans" : ""}${a.flags.includes(q.id) ? " flg" : ""}`}
              aria-label={`Question ${i + 1}${isAnswered(q.id) ? ", answered" : ""}${a.flags.includes(q.id) ? ", flagged" : ""}`}
              onClick={() => goTo(i)}
            >
              {i + 1}
            </button>
          ))}
        </nav>
        <div className="prog" aria-hidden="true">
          <i style={{ width: `${(answered / Math.max(1, s.questions.length)) * 100}%` }} />
        </div>
      </header>
      <main className="page narrow">
        {a.offline && (
          <p className="banner" role="status">
            You're offline. Your latest answers are not saved yet.
          </p>
        )}
        {lateBar}
        <div className="steps" aria-label="Sections">
          {Array.from({ length: s.count }, (_, i) => (
            <span
              key={i}
              className={i < s.index ? "done" : i === s.index ? "cur" : ""}
              aria-current={i === s.index ? "step" : undefined}
            >
              {i + 1}
            </span>
          ))}
        </div>
        <h1>{s.title}</h1>
        {s.description && <p className="pre muted">{s.description}</p>}
        <p className="muted">{plural(s.questions.length, "question")}</p>
        <form onSubmit={(e) => e.preventDefault()}>
          {s.questions.map((q, i) => {
            const given = a.answers[q.id] ?? [];
            const checkbox = q.type === "CHECKBOX";
            const choose = (o: string, checked: boolean) =>
              a.answer(q.id, checkbox ? q.options.filter((x) => (x === o ? checked : given.includes(x))) : [o]);
            return (
              <fieldset
                key={q.id}
                className="card q"
                id={`q-${i}`}
                tabIndex={-1}
                onClick={onCardClick}
                onKeyDown={onKey}
                onFocus={() => a.focus(q.id)}
              >
                <legend>
                  <span className="qn">{i + 1}</span>
                  <span className="pre">{q.title}</span>
                  {q.required && (
                    <span className="req" aria-label="required">
                      *
                    </span>
                  )}
                  <button
                    type="button"
                    className="flag"
                    aria-pressed={a.flags.includes(q.id)}
                    title="Flag to come back to"
                    aria-label={`Flag question ${i + 1}`}
                    onClick={() => a.toggleFlag(q.id)}
                  >
                    <Icon name="flag" />
                  </button>
                </legend>
                {q.code && <pre className="code">{preformatted(q.code)}</pre>}
                {q.figure && <Figure figure={q.figure} />}
                {checkbox && <p className="ohint">Select all that apply.</p>}
                {q.options.map((o, k) => (
                  <label key={o} className="opt">
                    <input
                      type={checkbox ? "checkbox" : "radio"}
                      name={q.id}
                      value={o}
                      checked={given.includes(o)}
                      onChange={(e) => choose(o, e.target.checked)}
                    />
                    <span>{o}</span>
                    {k < 9 && <kbd aria-hidden="true">{k + 1}</kbd>}
                  </label>
                ))}
              </fieldset>
            );
          })}
        </form>
        <div className="qfoot">
          <span className="muted">{`${answered} of ${s.questions.length} answered${flagged ? ` · ${flagged} flagged` : ""}`}</span>
          <button type="button" className="btn filled" disabled={busy !== null} onClick={ask}>
            {last ? "Submit assessment" : "Next section"}
            <Icon name={last ? "send" : "arrow_forward"} className="trail" />
          </button>
        </div>
      </main>
      <PoweredBy />
      </div>
      <Dialog
        open={confirm !== null}
        title={confirm?.last ? "Submit your answers?" : "Go to the next section?"}
        onClose={() => setConfirm(null)}
      >
        <p>{confirm?.text}</p>
        <div className="dlg-act">
          <button type="button" className="btn text" onClick={() => setConfirm(null)}>
            Cancel
          </button>
          <button type="button" className="btn filled" onClick={() => void go()}>
            {confirm?.last ? "Submit" : "Next section"}
          </button>
        </div>
      </Dialog>
      <Toast message={toast} />
    </div>
  );
}
