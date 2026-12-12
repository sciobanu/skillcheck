import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "../src/ui/ConfirmDialog";
import { Dialog } from "../src/ui/Dialog";
import { renderWithTheme } from "./render";

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open it</button>
      <Dialog open={open} title="Upload" onClose={() => setOpen(false)}>
        <p>Body</p>
      </Dialog>
    </>
  );
}

/** The dimmed layer behind the dialog – a click on it is a click outside. */
function overlay(): HTMLElement {
  return screen.getByTestId("dialog-overlay");
}

describe("Dialog", () => {
  it("is a dialog named by its title, with the title as a level-2 heading and no close button", async () => {
    renderWithTheme(<Dialog open title="Upload" onClose={() => {}}><p>Body</p></Dialog>);
    expect(await screen.findByRole("dialog", { name: "Upload" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Upload" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /close/i })).toBeNull();
  });

  it("ariaLabel overrides the accessible name", async () => {
    renderWithTheme(<Dialog open title="Upload" ariaLabel="Upload check" onClose={() => {}}>x</Dialog>);
    expect(await screen.findByRole("dialog", { name: "Upload check" })).toBeVisible();
  });

  it("Escape calls onClose once", async () => {
    const onClose = vi.fn();
    renderWithTheme(<Dialog open title="Upload" onClose={onClose}>x</Dialog>);
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open on Escape and on a click outside while work runs", async () => {
    const onClose = vi.fn();
    renderWithTheme(<Dialog open title="Upload" dismissible={false} onClose={onClose}>x</Dialog>);
    const dialog = await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(overlay());
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog).toBeVisible();
  });

  it("a click outside never closes it", async () => {
    const onClose = vi.fn();
    renderWithTheme(<Dialog open title="Upload" onClose={onClose}>x</Dialog>);
    await screen.findByRole("dialog");
    await userEvent.click(overlay());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("returns focus to the opener when it closes", async () => {
    renderWithTheme(<Opener />);
    const opener = screen.getByRole("button", { name: "Open it" });
    await userEvent.click(opener);
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });
});

describe("ConfirmDialog", () => {
  it("returns focus to the opener when it is mounted conditionally", async () => {
    function Asker() {
      const [show, setShow] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setShow(true)}>Ask</button>
          {show && <ConfirmDialog title="Sure?" text="Really?" confirmLabel="Do it" onConfirm={() => {}} onClose={() => setShow(false)} />}
        </>
      );
    }
    renderWithTheme(<Asker />);
    const opener = screen.getByRole("button", { name: "Ask" });
    await userEvent.click(opener);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(opener).toHaveFocus();
  });

  const props = { title: "Sure?", text: "Really?", confirmLabel: "Do it" };

  it("confirm calls onConfirm then onClose", async () => {
    const calls: string[] = [];
    renderWithTheme(
      <ConfirmDialog {...props} onConfirm={() => calls.push("confirm")} onClose={() => calls.push("close")} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Do it" }));
    expect(calls).toEqual(["confirm", "close"]);
  });

  it("Cancel only calls onClose", async () => {
    const calls: string[] = [];
    renderWithTheme(
      <ConfirmDialog {...props} onConfirm={() => calls.push("confirm")} onClose={() => calls.push("close")} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(calls).toEqual(["close"]);
  });
});
