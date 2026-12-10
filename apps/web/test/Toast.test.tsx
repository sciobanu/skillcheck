import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Toast } from "../src/ui/Toast";

it("the same text again is announced again", () => {
  const { rerender } = render(<Toast message={{ text: "Invitation link copied", at: 1 }} />);
  const region = screen.getByRole("status");
  expect(region).toHaveAttribute("aria-live", "polite");
  const first = screen.getByText("Invitation link copied");

  rerender(<Toast message={{ text: "Invitation link copied", at: 2 }} />);
  // The live region stays; its text node is replaced, which screen readers announce.
  expect(screen.getByRole("status")).toBe(region);
  expect(screen.getByText("Invitation link copied")).not.toBe(first);
});

it("clearing the message hides the toast", () => {
  const { rerender } = render(<Toast message={{ text: "Email sent.", at: 1 }} />);
  expect(screen.getByRole("status")).toHaveClass("toast", "on");
  rerender(<Toast message={null} />);
  expect(screen.getByRole("status")).not.toHaveClass("on");
});

it("no message shows nothing", () => {
  render(<Toast message={null} />);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});
