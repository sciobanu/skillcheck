import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { getTake } from "../api";
import { AuthCard, FormError } from "./AuthCard";

export function TakePage() {
  const { token = "" } = useParams();
  const take = useQuery({ queryKey: ["take", token], queryFn: () => getTake(token), retry: false });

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
  const { projectName, workspaceName, candidateName, state } = take.data;
  const text = {
    available: `Hello ${candidateName}. Your assessment is ready, and you'll be able to start it from this page soon.`,
    in_progress: "You have already started this assessment. Continuing it from this page comes soon.",
    submitted: "You have already submitted this assessment.",
    expired: `This link has expired. Ask ${workspaceName} for a new one.`,
    closed: "This assessment is closed.",
    unavailable: "This assessment isn't available right now. The hiring team has been told.",
  }[state];
  return (
    <AuthCard title={projectName} intro={workspaceName}>
      <p>{text}</p>
    </AuthCard>
  );
}
