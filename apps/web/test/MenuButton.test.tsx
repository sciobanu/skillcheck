import { screen } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { contrast } from "../src/theme/contrast";
import { theme } from "../src/theme/mantine";
import { MenuButton, type MenuItem } from "../src/ui/MenuButton";
import { resolveColor, schemeVars } from "./cssVars";

function setup(items: MenuItem[], label = "Actions") {
  const user = userEvent.setup();
  renderWithTheme(<MenuButton label={label} items={items} />);
  return { user, button: screen.getByRole("button", { name: label }) };
}

it("opens on click and lists items as menuitems", async () => {
  const edit = vi.fn();
  const { user, button } = setup([
    { heading: "Ada Example", sub: "ada@example.test" },
    { label: "Edit", icon: "pencil", onSelect: edit },
    { separator: true },
    { label: "Delete", icon: "trash", danger: true, onSelect: () => {} },
  ]);
  expect(button).toHaveAttribute("aria-haspopup", "menu");
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("menu")).toBeNull();

  await user.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  const menu = screen.getByRole("menu");
  expect(menu).toBeInTheDocument();
  expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Edit", "Delete"]);
  expect(screen.getByText("ada@example.test")).toBeInTheDocument();
  expect(screen.getByRole("separator")).toBeInTheDocument();
  // Only menu roles are direct children of the menu: the heading is presentational.
  expect(screen.getByText("Ada Example").parentElement).toHaveAttribute("role", "presentation");
  expect([...menu.children].map((c) => c.getAttribute("role"))).toEqual(["presentation", "menuitem", "separator", "menuitem"]);

  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  expect(edit).toHaveBeenCalledOnce();
  expect(screen.queryByRole("menu")).toBeNull();
});

it("arrow keys move and Enter selects", async () => {
  const a = vi.fn();
  const b = vi.fn();
  const c = vi.fn();
  const { user, button } = setup([
    { label: "First", onSelect: a },
    { label: "Off", onSelect: () => {}, disabled: true },
    { label: "Second", onSelect: b },
    { label: "Third", onSelect: c },
  ]);
  button.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("menuitem", { name: "First" })).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Second" })).toHaveFocus();
  await user.keyboard("{ArrowUp}{ArrowUp}");
  expect(screen.getByRole("menuitem", { name: "Third" })).toHaveFocus();
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Second" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(b).toHaveBeenCalledOnce();
  expect(a).not.toHaveBeenCalled();
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveFocus();
});

it("Escape closes and returns focus to the button", async () => {
  const { user, button } = setup([{ label: "Edit", onSelect: () => {} }]);
  button.focus();
  await user.keyboard(" ");
  expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveFocus();
});

it("Escape on the button closes the menu and keeps focus there", async () => {
  const { user, button } = setup([{ label: "Edit", onSelect: () => {} }]);
  await user.click(button);
  button.focus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(button).toHaveFocus();
});

it("closes on a click outside", async () => {
  const { user, button } = setup([{ label: "Edit", onSelect: () => {} }]);
  await user.click(button);
  await user.click(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("checked items are menuitemradio with aria-checked", async () => {
  const { user, button } = setup(
    [
      { label: "All", count: 7, checked: true, onSelect: () => {} },
      { label: "Invited", count: 2, checked: false, onSelect: () => {} },
    ],
    "Status: All",
  );
  await user.click(button);
  const radios = screen.getAllByRole("menuitemradio");
  expect(radios).toHaveLength(2);
  expect(radios[0]).toHaveAttribute("aria-checked", "true");
  expect(radios[1]).toHaveAttribute("aria-checked", "false");
  expect(radios[1]).toHaveTextContent("Invited2");
  expect(radios[0]).toHaveFocus();
});

it("an icon-only button is named by ariaLabel", () => {
  renderWithTheme(<MenuButton label="" variant="icon" icon="more_vert" ariaLabel="More actions" items={[]} />);
  expect(screen.getByRole("button", { name: "More actions" })).toBeInTheDocument();
});

it("the menu is labelled by its button", async () => {
  const { user, button } = setup([{ label: "Edit", onSelect: () => {} }], "Row actions");
  await user.click(button);
  expect(screen.getByRole("menu")).toHaveAttribute("aria-labelledby", button.id);
  expect(screen.getByRole("menu")).toHaveAccessibleName("Row actions");
});

it("an icon-only button without ariaLabel is named by its label", () => {
  renderWithTheme(<MenuButton label="More" variant="icon" icon="more_vert" items={[]} />);
  expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
});

it("an item's count is read apart from its label", async () => {
  const { user, button } = setup([
    { label: "Not invited", count: 1, checked: false, onSelect: () => {} },
    { label: "Edit", onSelect: () => {} },
  ]);
  await user.click(button);
  expect(screen.getByRole("menuitemradio", { name: "Not invited (1)" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
});

it("a long heading sub keeps its full text as a title", async () => {
  const { user, button } = setup([{ heading: "Ada", sub: "a-very-long-address@example.test" }]);
  await user.click(button);
  expect(screen.getByText("a-very-long-address@example.test")).toHaveAttribute("title", "a-very-long-address@example.test");
});

it("ArrowDown on the closed button opens the menu on the first item", async () => {
  const { user, button } = setup([{ label: "Edit", onSelect: () => {} }, { label: "Delete", onSelect: () => {} }]);
  button.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
});

it("a chip names its state and a hint is shown apart from the label", async () => {
  const { user, button } = setup([
    { label: "Two-step verification", chip: { label: "On", tone: "ok" }, onSelect: () => {} },
    { label: "Resend", hint: "Sends a new link", onSelect: () => {} },
  ]);
  await user.click(button);
  expect(screen.getByRole("menuitem", { name: "Two-step verification: On" })).toHaveTextContent("On");
  expect(screen.getByRole("menuitem", { name: "Resend" })).toHaveAccessibleDescription("Sends a new link");
});

it("the profile button shows initials and a titled dot only when asked", () => {
  const { unmount } = renderWithTheme(<MenuButton label="Ada Example" variant="profile" ariaLabel="Account: Ada Example" items={[]} dot="2FA is off" />);
  expect(screen.getByText("AE")).toBeInTheDocument();
  expect(screen.getByTitle("2FA is off")).toBeInTheDocument();
  unmount();
  renderWithTheme(<MenuButton label="Ada Example" variant="profile" ariaLabel="Account: Ada Example" items={[]} />);
  expect(screen.queryByTitle("2FA is off")).toBeNull();
});

// Menu.css: an item's text is `var(--menu-item-color)` (unless set inline), on the white or dark.6 dropdown, and on
// `--menu-item-hover` (else gray.1 or dark.4) when it is hovered or focused.
it.each(["light", "dark"] as const)("a danger item's text reads on the dropdown and when focused in %s", async (scheme) => {
  const { user, button } = setup([{ label: "Delete", icon: "trash", danger: true, onSelect: () => {} }]);
  await user.click(button);
  const style = screen.getByRole("menuitem", { name: "Delete" }).style;
  const shown = style.color || style.getPropertyValue("--menu-item-color");
  expect(shown).not.toBe("var(--mantine-color-red-6)");
  const vars = schemeVars(theme);
  const text = resolveColor(shown, vars, scheme);
  const dropdown = scheme === "light" ? "var(--mantine-color-white)" : "var(--mantine-color-dark-6)";
  const focus = style.getPropertyValue("--menu-item-hover") || (scheme === "light" ? "var(--mantine-color-gray-1)" : "var(--mantine-color-dark-4)");
  for (const bg of [dropdown, focus])
    expect(contrast(text, resolveColor(bg, vars, scheme)), bg).toBeGreaterThanOrEqual(4.5);
});
