import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { contrast } from "../src/theme/contrast";
import { theme } from "../src/theme/mantine";
import { Fold } from "../src/ui/Fold";
import { resolveColor, schemeVars } from "./cssVars";
import { renderWithTheme } from "./render";

describe("Fold", () => {
  it("is a heading whose name is the title, with the summary as its description", async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <Fold title="Danger area" summary="2 open · 1 joined">
        <p>Body text</p>
      </Fold>,
    );
    const heading = screen.getByRole("heading", { level: 2, name: "Danger area" });
    const button = within(heading).getByRole("button");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAccessibleDescription("2 open · 1 joined");
    expect(screen.getByText("Body text")).toBeInTheDocument();
    expect(screen.getByText("Body text")).not.toBeVisible();

    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(screen.getByText("Body text")).toBeVisible());
  });

  it("keeps the name to the title when a right slot is given", () => {
    renderWithTheme(
      <Fold title="Questions" summary="3 items" right={<span>5 pts</span>}>
        <p>Body</p>
      </Fold>,
    );
    const button = screen.getByRole("heading", { level: 2, name: "Questions" });
    expect(within(button).getByRole("button")).toHaveAccessibleDescription("3 items 5 pts");
  });

  it("uses the given heading level and puts id on the panel", () => {
    renderWithTheme(
      <Fold title="Security" order={3} id="security-panel">
        <p>Body</p>
      </Fold>,
    );
    const heading = screen.getByRole("heading", { level: 3, name: "Security" });
    expect(document.getElementById("security-panel")).toContainElement(screen.getByText("Body"));
    expect(within(heading).getByRole("button")).toHaveAttribute("aria-controls", "security-panel");
  });

  it("keeps aria-controls pointing at the panel when no id is given", () => {
    renderWithTheme(
      <Fold title="Plain" defaultOpen>
        <p>Body</p>
      </Fold>,
    );
    const controls = screen.getByRole("button", { name: "Plain" }).getAttribute("aria-controls");
    expect(controls).toBeTruthy();
    expect(document.getElementById(controls!)).toContainElement(screen.getByText("Body"));
  });

  it("starts open with defaultOpen", () => {
    renderWithTheme(
      <Fold title="Open one" defaultOpen>
        <p>Body</p>
      </Fold>,
    );
    expect(screen.getByRole("button", { name: "Open one" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Body")).toBeVisible();
  });

  it("keeps state typed into the body across close and open", async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <Fold title="Form" defaultOpen>
        <input aria-label="Note" />
      </Fold>,
    );
    await user.type(screen.getByLabelText("Note"), "kept");
    const button = screen.getByRole("button", { name: "Form" });
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    await user.click(button);
    expect(screen.getByLabelText("Note")).toHaveValue("kept");
  });

  // Accordion.css: a contained item is the page colour, gray.0 or white (open) in light; dark.6 or dark.7 in dark.
  it.each(["light", "dark"] as const)("a danger title reads on every background of the fold in %s", (scheme) => {
    renderWithTheme(
      <Fold title="Danger area" danger>
        <p>Body</p>
      </Fold>,
    );
    const vars = schemeVars(theme);
    const title = resolveColor(screen.getByText("Danger area").style.color, vars, scheme);
    const backgrounds = scheme === "light" ? ["#f8f9fa", "var(--mantine-color-gray-0)", "var(--mantine-color-white)"] : ["var(--mantine-color-dark-6)", "var(--mantine-color-dark-7)"];
    for (const bg of backgrounds) expect(contrast(title, resolveColor(bg, vars, scheme)), bg).toBeGreaterThanOrEqual(4.5);
  });
});
