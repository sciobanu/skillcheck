import { assessmentSummary, type AssessmentFile, type AssessmentSummary } from "@skillcheck/engine";
import backendDeveloper from "./templates/backend-developer.json" with { type: "json" };
import customerSupport from "./templates/customer-support.json" with { type: "json" };

export type TemplateId = "customer-support" | "backend-developer";
export type TemplateSummary = { id: string; description: string } & AssessmentSummary;

export const TEMPLATES: readonly { id: TemplateId; file: AssessmentFile }[] = [
  { id: "customer-support", file: customerSupport as AssessmentFile },
  { id: "backend-developer", file: backendDeveloper as AssessmentFile },
];

export function templateSummaries(): TemplateSummary[] {
  return TEMPLATES.map(({ id, file }) => ({ id, description: file.description ?? "", ...assessmentSummary(file) }));
}
