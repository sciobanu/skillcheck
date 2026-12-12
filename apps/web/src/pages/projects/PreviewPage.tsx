import { publicIntro } from "@skillcheck/engine";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getProject } from "../../api";
import { useMe } from "../../shell/useMe";
import { BrandScope } from "../../theme/BrandScope";
import { AuthCard, FormError } from "../AuthCard";
import { Hero } from "../take/Hero";
import { Intro } from "../take/Intro";
import { dur } from "../take/format";
import { localDriver, type LocalAttempt } from "../take/localDriver";
import { TestPage } from "../take/TestPage";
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
    <div className="pvbar" role="region" aria-label="Preview">
      <Icon name="visibility" />
      <span className="pvtext">Preview. You see what candidates see. Nothing is saved.</span>
      {attempt && !attempt.outcome() && (
        <button
          type="button"
          className="btn text"
          onClick={() => {
            attempt.skip();
            setRound(round + 1);
          }}
        >
          {attempt.isLast() ? "Finish now" : "Skip to next section"}
        </button>
      )}
      <Link className="btn text" to={back}>Exit preview</Link>
    </div>
  );

  let body;
  if (project.isError) {
    body = (
      <AuthCard title="Preview">
        <FormError message={project.error.message} />
      </AuthCard>
    );
  } else if (!project.data) {
    body = (
      <AuthCard title="Preview">
        <p role="status">Loading…</p>
      </AuthCard>
    );
  } else if (!file || !intro) {
    body = (
      <AuthCard title="Preview">
        <p>Upload an assessment file to preview this project.</p>
      </AuthCard>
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
          <main className="page narrow overlap">
            <div className="card">
              <p className="pv-score">{o ? `${o.grade.total} / ${o.grade.max}` : ""}</p>
              <p>{`Time used: ${dur(o?.usedMs ?? 0)}`}</p>
              <p>{`Result: ${RESULT_TEXT[o?.grade.result ?? "none"]}`}</p>
              {o?.grade.checks.length ? (
                <ul>
                  {o.grade.checks.map((c, i) => (
                    <li key={i}>{c.text}</li>
                  ))}
                </ul>
              ) : null}
              <div className="row end">
                <button type="button" className="btn outlined" onClick={() => setAttempt(null)}>Preview again</button>
                <Link className="btn filled" to={back}>Back to project</Link>
              </div>
            </div>
          </main>
        </>
      );
    };
    body = <TestPage key={round} driver={attempt} done={done} logoUrl={logoUrl} />;
  }

  return (
    <div className="pv">
      {bar}
      {body}
    </div>
  );
}
