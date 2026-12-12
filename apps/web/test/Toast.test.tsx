import { act, fireEvent, screen } from "@testing-library/react";
import { renderWithTheme } from "./render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toast } from "../src/ui/Toast";

it("the same text again is announced again", () => {
  const { rerender } = renderWithTheme(<Toast message={{ text: "Invitation link copied", at: 1 }} />);
  const region = screen.getByRole("status");
  expect(region).toHaveAttribute("aria-live", "polite");
  const first = screen.getByText("Invitation link copied");

  rerender(<Toast message={{ text: "Invitation link copied", at: 2 }} />);
  // The live region stays; its text node is replaced, which screen readers announce.
  expect(screen.getByRole("status")).toBe(region);
  expect(screen.getByText("Invitation link copied")).not.toBe(first);
});

it("clearing the message hides the toast", () => {
  const { rerender } = renderWithTheme(<Toast message={{ text: "Email sent.", at: 1 }} />);
  expect(screen.getByRole("status")).toHaveAttribute("data-shown", "true");
  rerender(<Toast message={null} />);
  expect(screen.getByRole("status")).toHaveAttribute("data-shown", "false");
});

it("no message shows nothing", () => {
  renderWithTheme(<Toast message={null} />);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

describe("timing, focus and action", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("renders an action button that calls onClick", () => {
    const onClick = vi.fn();
    renderWithTheme(<Toast message={{ text: "Invitation sent", at: 1, tone: "success", action: { label: "Undo", onClick } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("stays while focused and hides 6 s after blur", () => {
    renderWithTheme(<Toast message={{ text: "Saved", at: 1, action: { label: "Undo", onClick: () => {} } }} />);
    const region = screen.getByRole("status");
    const button = screen.getByRole("button", { name: "Undo" });
    act(() => button.focus());
    act(() => void vi.advanceTimersByTime(20_000));
    expect(region).toHaveAttribute("data-shown", "true");
    act(() => button.blur());
    act(() => void vi.advanceTimersByTime(5_900));
    expect(region).toHaveAttribute("data-shown", "true");
    act(() => void vi.advanceTimersByTime(200));
    expect(region).toHaveAttribute("data-shown", "false");
  });

  it("hides itself 6 s after it appears", () => {
    renderWithTheme(<Toast message={{ text: "Saved", at: 1 }} />);
    act(() => void vi.advanceTimersByTime(5_900));
    expect(screen.getByRole("status")).toHaveAttribute("data-shown", "true");
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.getByRole("status")).toHaveAttribute("data-shown", "false");
  });

  it("stays while hovered", () => {
    renderWithTheme(<Toast message={{ text: "Saved", at: 1 }} />);
    const region = screen.getByRole("status");
    fireEvent.mouseEnter(region);
    act(() => void vi.advanceTimersByTime(20_000));
    expect(region).toHaveAttribute("data-shown", "true");
    fireEvent.mouseLeave(region);
    act(() => void vi.advanceTimersByTime(6_100));
    expect(region).toHaveAttribute("data-shown", "false");
  });
});
