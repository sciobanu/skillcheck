import { HttpError } from "../http/errors.js";

export type ProjectStatus = "draft" | "ready" | "active" | "suspended" | "archived" | "deleted";
export type ProjectAction = "activate" | "suspend" | "resume" | "archive" | "reactivate" | "delete" | "restore";

export const PROJECT_ACTIONS = ["activate", "suspend", "resume", "archive", "reactivate", "delete", "restore"] as const;

/** A deleted project can be restored for this many days; then the sweep erases it. */
export const RESTORE_DAYS = 30;

const DAY_MS = 24 * 3600 * 1000;
const refuse = (message: string) => new HttpError(409, message);

/** What restore needs of a deleted project: the state it had before and when it was deleted. */
export type DeletedInfo = { before: ProjectStatus; deletedAt: number; now: number };

/** The state an action moves a project to; a wrong transition is a 409 with the reason. */
export function nextStatus(from: ProjectStatus, action: ProjectAction, deleted?: DeletedInfo): ProjectStatus {
  switch (action) {
    case "activate":
      if (from === "draft") throw refuse("Upload an assessment first.");
      if (from !== "ready") throw refuse("Only a ready project can be activated.");
      return "active";
    case "suspend":
      if (from !== "active") throw refuse("Only an active project can be suspended.");
      return "suspended";
    case "resume":
      if (from !== "suspended") throw refuse("Only a suspended project can be resumed.");
      return "active";
    case "archive":
      if (from !== "active" && from !== "suspended") throw refuse("Only an active or suspended project can be archived.");
      return "archived";
    case "reactivate":
      if (from !== "archived") throw refuse("Only an archived project can be reactivated.");
      return "active";
    case "delete":
      if (from === "active") throw refuse("Suspend or archive the project first.");
      if (from === "deleted") throw refuse("This project is already deleted.");
      return "deleted";
    case "restore":
      if (from !== "deleted") throw refuse("Only a deleted project can be restored.");
      if (!deleted || deleted.now - deleted.deletedAt >= RESTORE_DAYS * DAY_MS) {
        throw refuse("This project can no longer be restored.");
      }
      return deleted.before;
  }
}
