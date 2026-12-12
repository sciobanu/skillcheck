import type { InvitationView } from "../../api";
import { Icon } from "../../ui/Icon";

/** One invitation: the project name with its state. Its actions are in the row menu. */
import { openingText } from "../projects/ProjectCandidates";

export function InvitationChip({ invitation }: { invitation: InvitationView }) {
  const { state, score, attempts } = invitation;
  const total = score ? `${score.total}/${score.max}` : "";
  // A retake waiting makes the state link-based, but the view still carries the last score.
  const stateLabel =
    state === "scheduled" && invitation.opensAt
      ? `Scheduled · ${openingText(invitation.opensAt)}`
      : state === "waiting"
        ? "Waiting for start"
        : state === "not_sent"
      ? "Not sent"
      : state === "expired"
        ? "Expired"
        : state === "in_progress"
          ? "In progress"
          : state === "submitted"
            ? `Submitted${total ? ` · ${total}` : ""}${attempts > 1 ? ` · ${attempts} attempts` : ""}`
            : "";
  const lastScore = (state === "invited" || state === "not_sent" || state === "expired") && attempts > 0 && total ? `last score ${total}` : "";
  return (
    <span className={`proj${state === "not_sent" || state === "expired" ? " warn" : ""}`}>
      <Icon name="folder" />
      {invitation.projectName}
      {stateLabel && <> · {stateLabel}</>}
      {lastScore && <> · {lastScore}</>}
    </span>
  );
}
