import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { getProject } from "../../api";

/** Placeholder until the project page lands. */
export function ProjectPage() {
  const { projectId = "" } = useParams();
  const project = useQuery({ queryKey: ["project", projectId], queryFn: () => getProject(projectId) });
  return <h1>{project.data?.name ?? "Project"}</h1>;
}
