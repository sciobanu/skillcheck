import type { ReactNode } from "react";
import { Icon } from "./icons";

/*
 * Illustrations of Vettora's screens, drawn in HTML and CSS. Each one is a single
 * image for assistive technology (role="img" with a description), so nothing
 * inside them is focusable or read out piece by piece.
 */

function Shot({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <figure className={`lp-shot${className ? ` ${className}` : ""}`} role="img" aria-label={label}>
      {children}
    </figure>
  );
}

function Window({ title, children, dark }: { title: string; children: ReactNode; dark?: boolean }) {
  return (
    <div className={`lp-win${dark ? " lp-win-dark" : ""}`}>
      <div className="lp-win-bar">
        <i />
        <i />
        <i />
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

function AdminTabs({ on }: { on: "Projects" | "Candidates" }) {
  return (
    <div className="lp-adm-top">
      <img src="/brand/vettora-icon.svg" alt="" width="22" height="16" />
      {(["Projects", "Candidates", "Members"] as const).map((t) => (
        <span key={t} className={t === on ? "on" : undefined}>
          {t}
        </span>
      ))}
    </div>
  );
}

const CODE = `def f(items):
    seen = set()
    out = []
    for x in items:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out

print(f([3, 1, 3, 2, 1]))`;

/** The candidate's test page: section header, timers, navigator, one question. */
export function TestShot({ className }: { className?: string }) {
  const nav: ("done" | "cur" | "flag" | "")[] = ["cur", "done", "flag", "", "", ""];
  return (
    <Shot
      className={className}
      label="The candidate's test page: section 1 of 3, Reading code, with 6 minutes 12 seconds left in the section and 22 minutes 12 seconds left in total. A code question is shown with four options; the third option is chosen."
    >
      <Window title="Backend Developer – Screening">
        <div className="lp-test">
          <div className="lp-test-head">
            <div className="lp-test-sec">
              <small>Section 1 of 3</small>
              <b>Reading code</b>
            </div>
            <span className="lp-aa">Aa</span>
            <div className="lp-timers">
              <span className="lp-timer">
                <small>Section</small>
                <b>06:12</b>
              </span>
              <span className="lp-timer lp-timer-total">
                <svg viewBox="0 0 36 36" aria-hidden="true">
                  <circle cx="18" cy="18" r="15" />
                  <circle className="lp-ring" cx="18" cy="18" r="15" pathLength="100" />
                </svg>
                <span>
                  <small>Time left</small>
                  <b>22:12</b>
                </span>
              </span>
            </div>
          </div>
          <div className="lp-bar">
            <span style={{ width: "33%" }} />
          </div>
          <div className="lp-nav">
            {nav.map((s, i) => (
              <span key={i} className={s ? `lp-nav-${s}` : undefined}>
                {i + 1}
                {s === "flag" && <Icon name="flag" />}
              </span>
            ))}
          </div>
          <div className="lp-q">
            <p className="lp-q-title">
              <span className="lp-q-n">1</span>What does this Python code print?
            </p>
            <pre className="lp-code">{CODE}</pre>
            <ol className="lp-opts">
              {["[1, 2, 3]", "[3, 1, 3, 2, 1]", "[3, 1, 2]", "[3, 2, 1]"].map((o, i) => (
                <li key={o} className={i === 2 ? "on" : undefined}>
                  <kbd>{i + 1}</kbd>
                  <span className="lp-radio" />
                  <code>{o}</code>
                </li>
              ))}
            </ol>
          </div>
          <div className="lp-test-foot">
            <span>2 of 6 answered · 1 flagged</span>
            <span className="lp-fake-btn">Next section</span>
          </div>
        </div>
      </Window>
    </Shot>
  );
}

type Row = { name: string; extra?: string; chip: string; tone?: "ok" | "run" | "warn" };
const HERO_ROWS: Row[] = [
  { name: "Daniel Okafor", extra: "+50 %", chip: "Submitted · 29/36", tone: "ok" },
  { name: "Lena Fischer", chip: "In progress", tone: "run" },
  { name: "Tomás Rivera", chip: "Invited" },
];

function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .join("");
}

/** A compact Candidates list with invitation states and a score. */
export function CandidatesMini({ className }: { className?: string }) {
  return (
    <Shot
      className={className}
      label="The Candidates list: Daniel Okafor, with 50 percent extra time, submitted with a score of 29 out of 36; Lena Fischer in progress; Tomás Rivera invited."
    >
      <div className="lp-mini">
        <div className="lp-mini-head">
          <b>Candidates</b>
          <span>Backend Developer</span>
        </div>
        {HERO_ROWS.map((r) => (
          <div className="lp-mini-row" key={r.name}>
            <span className="lp-av">{initials(r.name)}</span>
            <span className="lp-mini-name">
              {r.name}
              {r.extra && <small>{r.extra} time</small>}
            </span>
            <span className={`lp-chip${r.tone ? ` lp-chip-${r.tone}` : ""}`}>{r.chip}</span>
          </div>
        ))}
      </div>
    </Shot>
  );
}

/** A project with its assessment summary, and the problem list of a rejected upload. */
export function ProjectShot() {
  const sections = [
    ["Reading code", "6", "9 min"],
    ["HTTP, data and APIs", "6 of 10", "8 min"],
    ["Engineering judgement", "6", "8 min"],
  ];
  return (
    <Shot
      className="lp-stack"
      label="A project page for Backend Developer – Screening: 25 minutes, 18 questions per candidate in three sections, options shuffled and a random question pool, with a Preview as candidate button. In front, an upload that was refused, listing the problem: Section B, question B4: a RADIO question has exactly one correct answer."
    >
      <Window title="Projects › Backend Developer – Screening">
        <AdminTabs on="Projects" />
        <div className="lp-proj">
          <div className="lp-proj-head">
            <div>
              <b>Backend Developer – Screening</b>
              <small>backend-developer.json</small>
            </div>
            <span className="lp-fake-btn lp-fake-tonal">Preview as candidate</span>
          </div>
          <div className="lp-chips">
            <span className="lp-chip">
              <Icon name="shuffle" />
              Questions shuffled
            </span>
            <span className="lp-chip">
              <Icon name="shuffle" />
              Options shuffled
            </span>
            <span className="lp-chip">
              <Icon name="layers" />
              Random question pools
            </span>
          </div>
          <div className="lp-facts">
            <span>
              <small>Time limit</small>
              <b>25 min</b>
            </span>
            <span>
              <small>Questions per candidate</small>
              <b>18</b>
            </span>
            <span>
              <small>Points per candidate</small>
              <b>36</b>
            </span>
          </div>
          <div className="lp-table">
            <div className="lp-tr lp-th">
              <span>Section</span>
              <span>Questions</span>
              <span>Time limit</span>
            </div>
            {sections.map(([s, q, t]) => (
              <div className="lp-tr" key={s}>
                <span>{s}</span>
                <span>{q}</span>
                <span>{t}</span>
              </div>
            ))}
          </div>
        </div>
      </Window>
      <div className="lp-float lp-problem">
        <Icon name="file" />
        <div>
          <b>This file can't be used</b>
          <p>Section B, question B4: a RADIO question has exactly one correct answer.</p>
        </div>
      </div>
    </Shot>
  );
}

const TABLE_ROWS: (Row & { email: string })[] = [
  { name: "Daniel Okafor", email: "daniel@example.test", extra: "+50 %", chip: "Backend Developer · Submitted · 29/36", tone: "ok" },
  { name: "Lena Fischer", email: "lena@example.test", chip: "Backend Developer · In progress", tone: "run" },
  { name: "Tomás Rivera", email: "tomas@example.test", chip: "Backend Developer" },
  { name: "Aisha Rahman", email: "aisha@example.test", extra: "+25 %", chip: "Backend Developer · Not sent", tone: "warn" },
];

/** The Candidates page: extra time, invitation states, the invitation menu. */
export function CandidatesShot() {
  return (
    <Shot
      className="lp-stack"
      label="The Candidates page with Download CSV and Add candidate buttons. Four candidates with their extra time and invitation state: submitted with a score of 29 out of 36, in progress, invited, and not sent. An open invitation menu offers Copy link, Resend email and Cancel invitation."
    >
      <Window title="Candidates">
        <AdminTabs on="Candidates" />
        <div className="lp-cands">
          <div className="lp-proj-head">
            <div>
              <b>Candidates</b>
              <small>Each invitation emails a personal link.</small>
            </div>
            <span className="lp-row">
              <span className="lp-fake-btn lp-fake-ghost">Download CSV</span>
              <span className="lp-fake-btn">Add candidate</span>
            </span>
          </div>
          <div className="lp-table lp-table-c">
            <div className="lp-tr lp-th">
              <span>Name</span>
              <span>Extra time</span>
              <span>Invitations</span>
            </div>
            {TABLE_ROWS.map((r) => (
              <div className="lp-tr" key={r.name}>
                <span className="lp-who">
                  <span className="lp-av">{initials(r.name)}</span>
                  <span>
                    {r.name}
                    <small>{r.email}</small>
                  </span>
                </span>
                <span>{r.extra ?? "–"}</span>
                <span>
                  <span className={`lp-chip${r.tone ? ` lp-chip-${r.tone}` : ""}`}>{r.chip}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </Window>
      <div className="lp-float lp-menu">
        <span>Copy link</span>
        <span>Resend email</span>
        <span className="lp-danger">Cancel invitation</span>
      </div>
    </Shot>
  );
}

/** The candidate's intro page: facts, rules, practice question and consent. */
export function IntroShot() {
  return (
    <Shot
      className="lp-stack"
      label="The candidate's intro page for Backend Developer – Screening: 25 minutes, 18 questions, 3 sections. It lists the rules before the start, offers an untimed practice question, and asks the candidate to tick a box agreeing to the privacy notice before pressing Begin assessment."
    >
      <Window title="Backend Developer – Screening" dark>
        <div className="lp-intro">
          <b className="lp-intro-title">Backend Developer – Screening</b>
          <div className="lp-intro-facts">
            <span>
              <Icon name="clock" />
              25 minutes
            </span>
            <span>
              <Icon name="file" />
              18 questions
            </span>
            <span>
              <Icon name="layers" />3 sections
            </span>
          </div>
          <div className="lp-intro-card">
            <b>Before you start</b>
            <ul>
              <li>The timer starts when you press Begin and keeps running if you close this page.</li>
              <li>When a section's time runs out, the next section starts on its own.</li>
              <li>Leaving this page, copying and pasting are recorded and shared with the hiring team.</li>
            </ul>
          </div>
          <div className="lp-intro-card">
            <b>Practice: which of these is a day of the week?</b>
            <div className="lp-practice">
              <span>January</span>
              <span className="on">Monday</span>
              <span>Winter</span>
              <span>Midnight</span>
            </div>
            <small className="lp-ok">Correct.</small>
          </div>
          <div className="lp-consent">
            <span className="lp-box">
              <Icon name="check" />
            </span>
            I have read the privacy notice and I agree to take this assessment under these conditions.
          </div>
          <span className="lp-fake-btn lp-fake-wide">Begin assessment</span>
        </div>
      </Window>
    </Shot>
  );
}

/** Three small moments of the test: a time warning, the offline bar, the thank-you screen. */
export function MomentShots() {
  return (
    <div className="lp-moments">
      <Shot className="lp-moment" label="A time warning on the test page: 1 minute left in this section.">
        <span className="lp-moment-tag">Warning</span>
        <div className="lp-toast">
          <Icon name="bell" />1 minute left in this section.
        </div>
      </Shot>
      <Shot
        className="lp-moment"
        label="The offline bar on the test page: You're offline. Your latest answers are not saved yet."
      >
        <span className="lp-moment-tag">Connection drop</span>
        <div className="lp-offline">
          <Icon name="offline" />
          You're offline. Your latest answers are not saved yet.
        </div>
      </Shot>
      <Shot
        className="lp-moment"
        label="The thank-you screen: Thank you, Lena! Your answers were submitted. The hiring team will review them and contact you."
      >
        <span className="lp-moment-tag">Submitted</span>
        <div className="lp-thanks">
          <b>Thank you, Lena!</b>
          <span>Your answers were submitted. The hiring team will review them and contact you.</span>
        </div>
      </Shot>
    </div>
  );
}
