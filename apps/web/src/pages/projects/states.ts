import type { MantineColor } from "@mantine/core";
import type { ProjectAction, ProjectStatus, Role } from "../../api";
import type { IconName } from "../../ui/Icon";

/** The states in the order the All projects filter lists them. */
export const STATES: ProjectStatus[] = ["draft", "ready", "active", "suspended", "archived", "deleted"];

export const STATE_LABEL: Record<ProjectStatus, string> = {
  draft: "Draft",
  ready: "Ready",
  active: "Active",
  suspended: "Suspended",
  archived: "Archived",
  deleted: "Deleted",
};

/** The Mantine colour of a state's badge and banner. */
export const STATE_COLOR: Record<ProjectStatus, MantineColor> = {
  draft: "gray",
  ready: "blue",
  active: "green",
  suspended: "yellow",
  archived: "gray",
  deleted: "red",
};

/** A deleted project can be restored for this many days; then it is erased (the API's RESTORE_DAYS). */
export const RESTORE_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

/** When the sweep erases a project deleted at `deletedAt`. */
export const erasedAt = (deletedAt: number) => deletedAt + RESTORE_DAYS * DAY_MS;

type ActionSpec = {
  label: string;
  icon: IconName;
  toast: string;
  danger?: boolean;
  /** Set for the actions that ask first: the dialog's title and its question. */
  confirm?: { title: string; text: (name: string) => string };
};

export const ACTIONS: Record<ProjectAction, ActionSpec> = {
  activate: { label: "Activate", icon: "play_arrow", toast: "Project activated" },
  suspend: {
    label: "Suspend",
    icon: "pause_circle",
    toast: "Project suspended",
    confirm: {
      title: "Suspend project",
      text: (n) => `Suspend “${n}”? New candidates can't start until you resume it. People already in the test can finish.`,
    },
  },
  resume: { label: "Resume", icon: "play_arrow", toast: "Project resumed" },
  archive: {
    label: "Archive",
    icon: "inventory_2",
    toast: "Project archived",
    confirm: {
      title: "Archive project",
      text: (n) => `Archive “${n}”? Candidate links close and the results become read-only. You can reactivate it later.`,
    },
  },
  reactivate: { label: "Reactivate", icon: "play_arrow", toast: "Project reactivated" },
  delete: {
    label: "Delete",
    icon: "trash",
    toast: `Project deleted. You can restore it for ${RESTORE_DAYS} days.`,
    danger: true,
    confirm: {
      title: "Delete project",
      text: (n) =>
        `Delete “${n}”? You can restore it for ${RESTORE_DAYS} days. After that the project and its candidates' results are erased.`,
    },
  },
  restore: { label: "Restore", icon: "rotate_ccw", toast: "Project restored" },
};

/**
 * The one action a state puts forward (an icon button); restore only while the project can still come back. A draft
 * that has an assessment counts as ready, as the API treats it.
 */
export function mainAction(
  p: { status: ProjectStatus; deletedAt: number | null; assessment: unknown },
  now = Date.now(),
): ProjectAction | null {
  switch (p.status) {
    case "draft":
      return p.assessment ? "activate" : null;
    case "ready":
      return "activate";
    case "suspended":
      return "resume";
    case "archived":
      return "reactivate";
    case "deleted":
      return p.deletedAt !== null && erasedAt(p.deletedAt) > now ? "restore" : null;
    default:
      return null;
  }
}

/** The other allowed actions, in the ⋮ menu. */
export const MENU_ACTIONS: Record<ProjectStatus, ProjectAction[]> = {
  draft: ["delete"],
  ready: ["delete"],
  active: ["suspend", "archive"],
  suspended: ["archive", "delete"],
  archived: ["delete"],
  deleted: [],
};

/** Only Owner and Admin change a project's state. */
export const canChangeState = (role: Role | undefined) => role === "owner" || role === "admin";

/** Why Delete is not offered on an active project. */
export const DELETE_ACTIVE_HINT = "Suspend or archive the project first.";

/** The banner under the header: what the state means. `date` is the formatted suspended or archived day. */
export function stateBanner(status: ProjectStatus, date: string): string | null {
  switch (status) {
    case "draft":
      return "Upload an assessment on the Assessment tab to get this project ready.";
    case "ready":
      return "The assessment is uploaded and checked. Preview it, then activate the project to start inviting candidates.";
    case "suspended":
      return `Suspended on ${date}. Candidates who open their link see that the test is paused; anyone already in the test can finish. Link expiry is paused too: on Resume, links get back the days they lost.`;
    case "archived":
      return `Archived on ${date}. Results stay readable; candidate links are closed. Reactivate the project to invite candidates again.`;
    default:
      return null;
  }
}
