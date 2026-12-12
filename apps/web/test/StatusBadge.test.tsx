import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "../src/ui/StatusBadge";
import { renderWithTheme } from "./render";

describe("StatusBadge", () => {
  it("exposes the status key and text", () => {
    renderWithTheme(<StatusBadge status="exp" color="red">Expired</StatusBadge>);
    const badge = screen.getByTestId("status");
    expect(badge).toHaveAttribute("data-status", "exp");
    expect(badge).toHaveTextContent("Expired");
  });

  it("passes title through", () => {
    renderWithTheme(<StatusBadge status="hold" color="orange" title="Until Friday">On hold</StatusBadge>);
    expect(screen.getByTestId("status")).toHaveAttribute("title", "Until Friday");
  });
});
