import type { ProjectStatus } from "../../api";
import { StatusBadge } from "../../ui/StatusBadge";
import { STATE_COLOR, STATE_LABEL } from "./states";

export function ProjectStateBadge({ status }: { status: ProjectStatus }) {
  return (
    <StatusBadge status={status} color={STATE_COLOR[status]} variant={status === "archived" ? "outline" : "light"}>
      {STATE_LABEL[status]}
    </StatusBadge>
  );
}
