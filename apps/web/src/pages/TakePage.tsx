import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Navigate, useParams } from "react-router-dom";
import { getTake } from "../api";
import { useBrand } from "../theme/palette";
import { AuthCard, FormError } from "./AuthCard";
import { Intro } from "./take/Intro";
import { ThankYou } from "./take/ThankYou";
import { sendStored, serverDriver } from "./take/useAttempt";

export function TakePage() {
  const { token = "" } = useParams();
  const take = useQuery({ queryKey: ["take", token], queryFn: () => getTake(token), retry: false });
  const submittedStart = take.data?.state === "submitted" ? take.data.startedAt : null;
  useBrand(take.data?.brandColor);

  // Closed while offline and reopened after the time ran out: what the device still holds goes out now.
  useEffect(() => {
    if (submittedStart !== null) void sendStored(serverDriver(token), submittedStart);
  }, [token, submittedStart]);

  if (take.isError) {
    return (
      <AuthCard title="Assessment">
        <FormError message={take.error.message} />
      </AuthCard>
    );
  }
  if (!take.data) {
    return (
      <AuthCard title="Assessment">
        <p role="status">Loading…</p>
      </AuthCard>
    );
  }
  const view = take.data;
  const { projectName, workspaceName, state } = view;
  if (state === "in_progress") return <Navigate to={`/a/${encodeURIComponent(token)}/test`} replace />;
  if (state === "submitted") {
    return (
      <ThankYou
        company={workspaceName}
        logoUrl={view.logoUrl}
        candidateName={view.candidateName}
        autoSubmitted={view.autoSubmitted}
      />
    );
  }
  if (state === "available" && view.intro) return <Intro token={token} take={{ ...view, intro: view.intro }} />;

  const text = {
    expired: `This link has expired. Ask ${workspaceName} for a new one.`,
    closed: "This assessment is closed.",
  }[state as "expired" | "closed"] ?? "This assessment isn't available right now. The hiring team has been told.";
  return (
    <AuthCard title={projectName} intro={workspaceName}>
      <p>{text}</p>
    </AuthCard>
  );
}
