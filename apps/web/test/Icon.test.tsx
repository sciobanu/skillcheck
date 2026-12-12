import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { CANDIDATE_ICONS, CandidateIcon, type CandidateIconName } from "../src/ui/CandidateIcon";
import { ICONS, Icon, type IconName } from "../src/ui/Icon";

it("every icon name used in the app renders an svg", () => {
  const names = Object.keys(ICONS) as IconName[];
  expect(names.length).toBeGreaterThan(50);
  for (const name of names) {
    const { container, unmount } = render(<Icon name={name} />);
    expect(container.querySelector("svg"), name).not.toBeNull();
    unmount();
  }
});

it("icons are hidden from screen readers", () => {
  const { container } = render(<Icon name="arrow_back" size={18} className="extra" />);
  const svg = container.querySelector("svg")!;
  expect(svg).toHaveAttribute("aria-hidden", "true");
  expect(svg).toHaveAttribute("width", "18");
  expect(svg).toHaveClass("ic", "extra");
});

it("the candidate pages' icons draw the same markup as the app's", () => {
  for (const name of Object.keys(CANDIDATE_ICONS) as CandidateIconName[]) {
    const a = render(<CandidateIcon name={name} size={18} className="extra" />);
    const b = render(<Icon name={name} size={18} className="extra" />);
    expect(a.container.innerHTML, name).toBe(b.container.innerHTML);
    a.unmount();
    b.unmount();
  }
});
