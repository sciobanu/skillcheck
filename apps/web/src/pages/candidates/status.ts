import type { MantineColor } from "@mantine/core";
import type { CandidateView, InvitationView } from "../../api";

export type CandidateStatus =
  | "in_progress"
  | "to_review"
  | "expired"
  | "waiting"
  | "invited"
  | "advance"
  | "hold"
  | "reject"
  | "not_invited";

/** Most urgent first: the candidate shows the earliest status among their invitations. */
export const STATUS_ORDER: CandidateStatus[] = [
  "in_progress",
  "to_review",
  "expired",
  "waiting",
  "invited",
  "advance",
  "hold",
  "reject",
  "not_invited",
];

export const STATUS_LABEL: Record<CandidateStatus, string> = {
  in_progress: "In progress",
  to_review: "To review",
  expired: "Expired",
  waiting: "Waiting for start",
  invited: "Invited",
  advance: "Advanced",
  hold: "On hold",
  reject: "Rejected",
  not_invited: "Not invited",
};

/** Badge colour per status (light variant, always shown with the label). */
export const STATUS_COLOR: Record<CandidateStatus, MantineColor> = {
  in_progress: "blue",
  to_review: "grape",
  expired: "red",
  waiting: "yellow",
  invited: "blue",
  advance: "green",
  hold: "orange",
  reject: "red",
  not_invited: "gray",
};

export function invitationStatus(i: InvitationView): Exclude<CandidateStatus, "not_invited"> {
  switch (i.state) {
    case "in_progress":
      return "in_progress";
    case "submitted":
      return i.decision ?? "to_review";
    case "expired":
      return "expired";
    case "scheduled":
    case "waiting":
      return "waiting";
    default:
      return "invited";
  }
}

const rank = (i: InvitationView) => STATUS_ORDER.indexOf(invitationStatus(i));

const labelOf = (i: InvitationView) => {
  const status = invitationStatus(i);
  return status === "to_review" && i.score ? `${STATUS_LABEL[status]} · ${i.score.total}/${i.score.max}` : STATUS_LABEL[status];
};

export function candidateStatus(c: CandidateView): { status: CandidateStatus; label: string; title: string } {
  if (c.invitations.length === 0) {
    return { status: "not_invited", label: STATUS_LABEL.not_invited, title: STATUS_LABEL.not_invited };
  }
  const top = c.invitations.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  return {
    status: invitationStatus(top),
    label: labelOf(top),
    title: c.invitations.map((i) => `${i.projectName}: ${labelOf(i)}${i.state === "not_sent" ? " (email not sent)" : ""}`).join("\n"),
  };
}
