import type { MantineColor } from "@mantine/core";
import type { ProjectStatus } from "../../api";
import { StatusBadge } from "../../ui/StatusBadge";
import { STATE_LABEL } from "./states";

const COLOR: Record<ProjectStatus, MantineColor> = {
  draft: "gray",
  ready: "blue",
  active: "green",
  suspended: "yellow",
  archived: "gray",
  deleted: "red",
};

export function ProjectStateBadge({ status }: { status: ProjectStatus }) {
  return (
    <StatusBadge status={status} color={COLOR[status]} variant={status === "archived" ? "outline" : "light"}>
      {STATE_LABEL[status]}
    </StatusBadge>
  );
}
