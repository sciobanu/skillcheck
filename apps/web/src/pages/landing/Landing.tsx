import { Icon, type IconName } from "./icons";
import { CandidatesMini, CandidatesShot, IntroShot, MomentShots, ProjectShot, TestShot } from "./mockups";
import "./landing.css";

type Point = { icon: IconName; title: string; text: string };

const STEPS: Point[] = [
  { icon: "folder", title: "Create a project", text: "One project per role or hiring round, with a welcome message for candidates." },
  { icon: "file", title: "Add the questions", text: "Upload a question file, or start from a ready-made template." },
  { icon: "send", title: "Invite candidates", text: "Add them one by one or import a CSV. Each gets a personal link by email." },
  { icon: "stopwatch", title: "They take a timed test", text: "Rules, a practice question, the privacy notice, then the clock starts." },
  { icon: "score", title: "See the scores", text: "Each submitted test is scored and the score shows next to the candidate." },
];

const CANDIDATE_POINTS: Point[] = [
  {
    icon: "clock",
    title: "The server keeps the time",
    text: "Section and total time limits are measured on the server. When a section's time is up the next one starts, and when the total time is up the test is submitted, even if the page was closed.",
  },
  {
    icon: "saved",
    title: "Every answer saved as it's given",
    text: "Each choice is sent straight away. Opening the link again picks up where the candidate left off.",
  },
  {
    icon: "offline",
    title: "Short connection drops are fine",
    text: "While offline, answers are kept on the device and sent when the connection is back. Answers that arrive within a minute of a time limit still count.",
  },
  {
    icon: "shuffle",
    title: "Their own draw and order",
    text: "When the question file asks for it, each candidate gets their own draw from a question pool, with questions and options in their own order.",
  },
  {
    icon: "keyboard",
    title: "Keyboard and larger text",
    text: "Press 1–9 to choose an option, flag a question to come back to, and switch on larger text.",
  },
  {
    icon: "bell",
    title: "Warned before time runs out",
    text: "Reminders at 5 minutes and 1 minute left in total, and 1 minute before a timed section ends.",
  },
];

const FAIR_POINTS: Point[] = [
  {
    icon: "consent",
    title: "Privacy notice and consent",
    text: "Candidates read a privacy notice and tick a box to agree before they begin. The time they agreed is stored with their attempt.",
  },
  {
    icon: "hourglass",
    title: "Extra time where it's needed",
    text: "Give a candidate +25 %, +50 % or +100 %. Their timers include it, and the intro tells them how much time they have.",
  },
  {
    icon: "eye",
    title: "Clear about what's recorded",
    text: "Answers, time spent, leaving the page, copying and pasting are recorded for your hiring team. Candidates are told before they start.",
  },
  {
    icon: "lock",
    title: "Answer keys stay on the server",
    text: "The candidate's browser gets one section at a time, without correct answers or points. Scoring happens on the server.",
  },
  {
    icon: "shield",
    title: "Each company's data kept apart",
    text: "Your workspace's data is separated from other companies' by the server, and again by the database itself.",
  },
];

const TEAM_POINTS: Point[] = [
  {
    icon: "building",
    title: "A workspace for your company",
    text: "Signing up creates your company's workspace. Confirm your email address, and you can invite candidates.",
  },
  {
    icon: "users",
    title: "Your colleagues, by invitation",
    text: "Invite team members by email. They join your workspace and work on the same projects and candidates.",
  },
  {
    icon: "swap",
    title: "More than one workspace",
    text: "One person can belong to several workspaces and switch between them. The owner can hand over ownership.",
  },
];

function Checks({ items }: { items: string[] }) {
  return (
    <ul className="lp-checks">
      {items.map((t) => (
        <li key={t}>
          <Icon name="check" />
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

function SignUpLink({ appUrl, className = "lp-btn lp-btn-primary" }: { appUrl: string; className?: string }) {
  return (
    <a href={`${appUrl}/signup`} className={className}>
      Sign up free
    </a>
  );
}

/** The public landing page. Its calls to action open the app at `appUrl` (no trailing slash). */
export function Landing({ appUrl }: { appUrl: string }) {
  return (
    <div className="lp">
      <a className="lp-skip" href="#main">
        Skip to content
      </a>

      <header className="lp-header">
        <div className="lp-wrap lp-header-in">
          <a href="/" className="lp-logo">
            <img src="/brand/vettora-horizontal-dark.svg" alt="Vettora" width="570" height="170" />
          </a>
          <nav className="lp-topnav" aria-label="Sections">
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#candidate">Candidates' view</a>
            <a href="#pricing">Pricing</a>
          </nav>
          <div className="lp-header-cta">
            <a href={`${appUrl}/signin`} className="lp-signin">
              Sign in
            </a>
            <SignUpLink appUrl={appUrl} className="lp-btn lp-btn-primary lp-btn-sm" />
          </div>
        </div>
      </header>

      <main id="main">
        <section className="lp-hero lp-dark" aria-labelledby="hero-title">
          <div className="lp-glow" aria-hidden="true" />
          <div className="lp-wrap lp-hero-in">
            <div className="lp-hero-copy">
              <p className="lp-pill">
                <span className="lp-pill-dot" aria-hidden="true" />
                Free during early access
              </p>
              <h1 id="hero-title">
                Timed skill assessments <span className="lp-grad-text">for the people you hire.</span>
              </h1>
              <p className="lp-lead">
                Vettora gives your hiring team one place to set a timed multiple-choice test, invite candidates by email
                and see each candidate's score. The server keeps the time and saves every answer as it is given.
              </p>
              <div className="lp-ctas">
                <SignUpLink appUrl={appUrl} />
                <a href={`${appUrl}/signin`} className="lp-btn lp-btn-ghost">
                  Sign in
                </a>
              </div>
              <p className="lp-fine">No card needed. Up to 25 candidates a month while Vettora is in early access.</p>
            </div>
            <div className="lp-hero-art">
              <TestShot className="lp-hero-test" />
              <CandidatesMini className="lp-hero-mini" />
            </div>
          </div>
        </section>

        <section id="how" className="lp-section lp-how" aria-labelledby="how-title">
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <p className="lp-eyebrow">How it works</p>
              <h2 id="how-title">From question file to scores in five steps</h2>
            </div>
            <ol className="lp-steps">
              {STEPS.map((s, i) => (
                <li key={s.title} className="lp-step lp-reveal">
                  <span className="lp-step-n" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="lp-step-icon">
                    <Icon name={s.icon} />
                  </span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="features" className="lp-section lp-features" aria-labelledby="features-title">
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <p className="lp-eyebrow">For your hiring team</p>
              <h2 id="features-title">What your hiring team can do</h2>
            </div>

            <div className="lp-feature lp-reveal">
              <div className="lp-feature-copy">
                <p className="lp-kicker">
                  <Icon name="file" />
                  Projects and question files
                </p>
                <h3>Your questions, checked before anyone sees them</h3>
                <p>
                  Each project holds one assessment: sections with their own time limits, single- and multiple-answer
                  questions, points and correct answers. Vettora checks the file when you upload it and lists every
                  problem, so a broken question never reaches a candidate.
                </p>
                <Checks
                  items={[
                    "Start from a template for a customer support associate or a backend developer.",
                    "Read every question and answer, and edit a question in place.",
                    "Preview the assessment as a candidate sees it. Nothing is saved or counted.",
                    "Duplicate a project for the next round, archive it when you're done, download the file at any time.",
                  ]}
                />
              </div>
              <ProjectShot />
            </div>

            <div className="lp-feature lp-feature-flip lp-reveal">
              <div className="lp-feature-copy">
                <p className="lp-kicker">
                  <Icon name="mail" />
                  Candidates and invitations
                </p>
                <h3>A personal link for every candidate</h3>
                <p>
                  Candidates don't need an account or a password. Each invitation emails a personal link to one
                  assessment, and the link expires after the number of days you choose for the project (14 unless you
                  change it).
                </p>
                <Checks
                  items={[
                    "Add candidates one by one, or import a CSV file of up to 500 rows.",
                    "Give extra time: +25 %, +50 % or +100 %.",
                    "Resend the email, copy the link to send it another way, or cancel the invitation.",
                    "See who is invited, in progress or submitted, with the score.",
                    "Allow a retake when it's fair. The earlier attempt is kept.",
                  ]}
                />
              </div>
              <CandidatesShot />
            </div>

            <ul className="lp-cards lp-cards-3">
              {TEAM_POINTS.map((p) => (
                <li key={p.title} className="lp-card lp-reveal">
                  <span className="lp-card-icon">
                    <Icon name={p.icon} />
                  </span>
                  <h3>{p.title}</h3>
                  <p>{p.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="candidate" className="lp-section lp-dark lp-cand" aria-labelledby="candidate-title">
          <div className="lp-glow lp-glow-2" aria-hidden="true" />
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <p className="lp-eyebrow">What the candidate sees</p>
              <h2 id="candidate-title">A test page that's clear about the rules</h2>
              <p className="lp-sub">
                Before the clock starts, candidates see how long the test takes, how many questions and sections it
                has, and the rules. They can try an untimed practice question first.
              </p>
            </div>
            <div className="lp-cand-grid">
              <IntroShot />
              <ul className="lp-points">
                {CANDIDATE_POINTS.map((p) => (
                  <li key={p.title} className="lp-reveal">
                    <span className="lp-point-icon">
                      <Icon name={p.icon} />
                    </span>
                    <div>
                      <h3>{p.title}</h3>
                      <p>{p.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <MomentShots />
          </div>
        </section>

        <section id="fair" className="lp-section lp-fair" aria-labelledby="fair-title">
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <p className="lp-eyebrow">Fair and private</p>
              <h2 id="fair-title">Fair to candidates, open about what's recorded</h2>
            </div>
            <ul className="lp-cards lp-cards-fair">
              {FAIR_POINTS.map((p) => (
                <li key={p.title} className="lp-card lp-reveal">
                  <span className="lp-card-icon">
                    <Icon name={p.icon} />
                  </span>
                  <h3>{p.title}</h3>
                  <p>{p.text}</p>
                </li>
              ))}
              <li className="lp-card lp-card-note lp-reveal">
                <h3>A note on the activity record</h3>
                <p>
                  It can't prove or prevent cheating, and leaving a page can have innocent reasons. Treat it as one
                  signal among others.
                </p>
              </li>
            </ul>
          </div>
        </section>

        <section id="pricing" className="lp-section lp-pricing" aria-labelledby="pricing-title">
          <div className="lp-wrap lp-pricing-in">
            <div className="lp-pricing-copy lp-reveal">
              <p className="lp-eyebrow">Pricing</p>
              <h2 id="pricing-title">Free during early access</h2>
              <p className="lp-sub">
                Vettora is free while it is in early access. Paid plans may come later; until then there is nothing to
                pay and no card to enter.
              </p>
              <h3>How candidates are counted</h3>
              <Checks
                items={[
                  "A candidate counts when they press Begin. Invitations that are never started, and your own previews, don't count.",
                  "A retake you allow counts again.",
                  "The count starts again on the first day of each month.",
                  "At the limit, candidates who haven't started see that the test isn't available right now, and your team gets an email. Anyone already started can finish.",
                ]}
              />
            </div>
            <div className="lp-price lp-reveal">
              <p className="lp-price-label">Early access</p>
              <p className="lp-price-big">Free</p>
              <p className="lp-price-cap">
                Up to <strong>25 candidates</strong> started per month, per workspace
              </p>
              <Checks
                items={[
                  "Everything described on this page",
                  "Invite colleagues to your workspace",
                  "No card needed to sign up",
                ]}
              />
              <SignUpLink appUrl={appUrl} className="lp-btn lp-btn-primary lp-btn-wide" />
            </div>
          </div>
        </section>

        <section className="lp-final lp-dark" aria-labelledby="final-title">
          <div className="lp-glow lp-glow-3" aria-hidden="true" />
          <div className="lp-wrap lp-final-in lp-reveal">
            <img className="lp-final-mark" src="/brand/vettora-icon.svg" alt="" width="350" height="244" />
            <h2 id="final-title">Set up your first assessment</h2>
            <p className="lp-sub">
              Create your workspace, start from a template or upload your own questions, and send the first invitation.
            </p>
            <div className="lp-ctas lp-ctas-center">
              <SignUpLink appUrl={appUrl} />
              <a href={`${appUrl}/signin`} className="lp-btn lp-btn-ghost">
                Sign in
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-in">
          <div className="lp-footer-brand">
            <img src="/brand/vettora-horizontal-dark.svg" alt="Vettora" width="570" height="170" />
            <p>Timed multiple-choice skill assessments for hiring teams. Free during early access.</p>
          </div>
          <nav aria-label="Footer">
            <ul>
              <li>
                <a href="#how">How it works</a>
              </li>
              <li>
                <a href="#features">Features</a>
              </li>
              <li>
                <a href="#candidate">Candidates' view</a>
              </li>
              <li>
                <a href="#fair">Fair and private</a>
              </li>
              <li>
                <a href="#pricing">Pricing</a>
              </li>
            </ul>
            <ul>
              <li>
                <a href={`${appUrl}/signin`}>Sign in</a>
              </li>
              <li>
                <a href={`${appUrl}/signup`}>Sign up free</a>
              </li>
            </ul>
            <ul aria-label="Legal">
              <li>
                <a href="/privacy">Privacy policy</a>
              </li>
              <li>
                <a href="/terms">Terms of service</a>
              </li>
              <li>
                <a href="/dpa">Data-processing agreement</a>
              </li>
              <li>
                <a href="/subprocessors">Sub-processors</a>
              </li>
            </ul>
          </nav>
        </div>
        <div className="lp-wrap lp-footer-base">
          <span>© {__BUILD_YEAR__} Vettora</span>
        </div>
      </footer>
    </div>
  );
}
