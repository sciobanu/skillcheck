import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ProjectStatus } from "../src/api";
import { ProjectStateBadge } from "../src/pages/projects/ProjectStateBadge";
import { renderWithTheme } from "./render";

describe("ProjectStateBadge", () => {
  it.each<[ProjectStatus, string]>([
    ["draft", "Draft"],
    ["ready", "Ready"],
    ["active", "Active"],
    ["suspended", "Suspended"],
    ["archived", "Archived"],
    ["deleted", "Deleted"],
  ])("shows %s as text with its status key", (status, label) => {
    renderWithTheme(<ProjectStateBadge status={status} />);
    const badge = screen.getByTestId("status");
    expect(badge).toHaveAttribute("data-status", status);
    expect(badge).toHaveTextContent(label);
  });

  it("draws Archived as an outline so it differs from Draft", () => {
    renderWithTheme(
      <>
        <ProjectStateBadge status="draft" />
        <ProjectStateBadge status="archived" />
      </>,
    );
    const [draft, archived] = screen.getAllByTestId("status");
    expect(draft).toHaveAttribute("data-variant", "light");
    expect(archived).toHaveAttribute("data-variant", "outline");
  });
});
