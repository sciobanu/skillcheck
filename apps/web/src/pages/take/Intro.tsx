import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { dayOf, isDateField } from "@skillcheck/engine";
import { ApiError, beginAttempt, type TakeView } from "../../api";
import { FormError } from "../AuthCard";
import { Hero } from "./Hero";
import { minutes, plural } from "./format";
import { markStarted } from "./activity";
import { forgetStored } from "./useAttempt";
import { Icon } from "../../ui/Icon";
import { PoweredBy } from "../../ui/PoweredBy";
import { Waiting } from "./Waiting";

const PRACTICE = {
  title: "Practice: which of these is a day of the week?",
  options: ["January", "Monday", "Winter", "Midnight"],
  correct: "Monday",
};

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
        <div className="facts">
          <span><Icon name="timer" />{allowed}</span>
          <span><Icon name="format_list_numbered" />{plural(total, "question")}</span>
          <span><Icon name="view_agenda" />{plural(intro.sections.length, "section")}</span>
        </div>
      </Hero>
      <main className="page narrow overlap">
        {welcome && (
          <div className="card">
            <div className="welcome">{welcome}</div>
          </div>
        )}
        <div className="card">
          <h2>Before you start</h2>
          <ul className="rules">
            <li>
              <Icon name="timer" />
              <span>
                You have <b>{allowed}</b>
                {` in total${extra > 0 ? `, including ${extra}% extra time` : ""}. The timer starts when you press Begin and keeps running if you close this page.`}
              </span>
            </li>
            {intro.sections.some((s) => s.timeLimitMinutes) && (
              <li>
                <Icon name="hourglass_bottom" />
                <span>Each section has its own time. When it runs out, the next section starts on its own. You'll get a warning shortly before.</span>
              </li>
            )}
            <li>
              <Icon name="block" />
              <span>You can't go back to a section after you leave it. Within a section, use the numbers at the top to jump between questions and the flag to mark one to come back to.</span>
            </li>
            <li>
              <Icon name="visibility" />
              <span>Stay on this page while you work: leaving it, copying and pasting are recorded and shared with the hiring team.</span>
            </li>
            <li>
              <Icon name="keyboard" />
              <span>Tip: after clicking a question, press 1–9 to choose an option. The text-size button makes the text larger.</span>
            </li>
            <li>
              <Icon name="send" />
              <span>When the total time runs out, your answers are submitted automatically.</span>
            </li>
            <li>
              <Icon name="wifi_off" />
              <span>If your connection drops, keep going: your answers are kept on this device and sent when you're back online. Answers that reach us more than a minute after a time limit can't count.</span>
            </li>
          </ul>
          <table className="dt">
            <thead>
              <tr>
                <th>Section</th>
                <th className="n">Questions</th>
                <th className="n">Time</th>
              </tr>
            </thead>
            <tbody>
              {intro.sections.map((s, i) => (
                <tr key={i}>
                  <td>{s.title}</td>
                  <td className="n">{s.questionCount}</td>
                  <td className="n">{s.timeLimitMinutes ? minutes(s.timeLimitMinutes, timeFactor) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {take.state === "waiting" ? (
          <Waiting token={token} opensAt={take.opensAt} serverNow={take.now} />
        ) : (
          <>
        <fieldset className="card q practice">
          <legend>
            <span className="qn"><Icon name="school" /></span>
            <span className="pre">{PRACTICE.title}</span>
          </legend>
          <p className="ohint">Not timed and not scored: just try how answering works.</p>
          {PRACTICE.options.map((o) => (
            <label key={o} className="opt">
              <input type="radio" name="practice" value={o} checked={practice === o} onChange={() => setPractice(o)} />
              <span>{o}</span>
            </label>
          ))}
          <p
            role="status"
            className={`pfb${practice === null ? "" : practice === PRACTICE.correct ? " ok" : " bad"}`}
          >
            {practice === null ? "" : practice === PRACTICE.correct ? "Correct." : `Not quite: the answer is ${PRACTICE.correct}.`}
          </p>
        </fieldset>

        <form className="card" onSubmit={submit}>
          <h2 style={{ marginBottom: 14 }}>Your details</h2>
          {intro.candidateFields.map((f, i) =>
            // Date fields aren't asked: the day the candidate begins is recorded instead.
            isDateField(f.title) ? null : (
              <label key={i} className="tf">
                <span>
                  {f.title}
                  {f.required && <span className="req" aria-hidden="true">{" *"}</span>}
                </span>
                <input
                  value={values[i] ?? ""}
                  aria-required={f.required ? true : undefined}
                  maxLength={200}
                  onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))}
                />
              </label>
            ),
          )}
          <details style={{ margin: "4px 0 10px" }}>
            <summary className="link" style={{ display: "inline" }}>Read the privacy notice</summary>
            <p className="pre small muted" style={{ marginTop: 8 }}>{privacyNotice}</p>
          </details>
          <label className="consent">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>I have read the privacy notice and I agree to take this assessment under these conditions.</span>
          </label>
          <FormError message={consentError || begin.error?.message} />
          <div className="row end">
            <button className="btn filled" type="submit" disabled={begin.isPending}>
              Begin assessment
              <Icon name="play_arrow" className="trail" />
            </button>
          </div>
        </form>
          </>
        )}
      </main>
      <PoweredBy />
    </>
  );
}
