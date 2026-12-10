import { render } from "@testing-library/react";
import { expect, it } from "vitest";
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
