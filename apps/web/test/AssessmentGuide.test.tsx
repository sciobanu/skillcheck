import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import prompt from "../../../assessment-generator-prompt.md?raw";
import { AssessmentGuide } from "../src/pages/projects/AssessmentGuide";

let writeText: ReturnType<typeof vi.fn>;
let open: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(async () => {});
  open = vi.fn(() => null);
  vi.stubGlobal("open", open);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openGuide() {
  const user = userEvent.setup();
  // After setup, which installs its own clipboard.
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(<AssessmentGuide />);
  await user.click(screen.getByRole("button", { name: /How to create an assessment/ }));
  // Run waits for the prompt, which loads when the guide opens.
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Run in ChatGPT" })).toBeEnabled());
  return user;
}

it("runs the prompt in ChatGPT by default: copies it and opens a chat that starts with it", async () => {
  const user = await openGuide();
  expect(screen.getByRole("radio", { name: "ChatGPT" })).toBeChecked();

  await user.click(screen.getByRole("button", { name: "Run in ChatGPT" }));

  expect(open).toHaveBeenCalledWith(`https://chatgpt.com/?q=${encodeURIComponent(prompt)}`, "_blank", "noopener");
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(prompt));
  expect(await screen.findByRole("status")).toHaveTextContent("ChatGPT opened in a new tab with the prompt.");
});

it("opens Claude with the prompt filled in, ready to send", async () => {
  const user = await openGuide();
  await user.click(screen.getByRole("radio", { name: "Claude" }));
  await user.click(screen.getByRole("button", { name: "Run in Claude" }));

  expect(open).toHaveBeenCalledWith(`https://claude.ai/new?q=${encodeURIComponent(prompt)}`, "_blank", "noopener");
  expect(await screen.findByRole("status")).toHaveTextContent("Claude opened in a new tab with the prompt filled in. Press send to start.");
});

it("for Gemini, explains it can't take the prompt in a link and offers the prompt as a file to upload", async () => {
  const created: Blob[] = [];
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = (b: Blob) => (created.push(b), "blob:x");
  URL.revokeObjectURL = () => {};
  try {
    const user = await openGuide();
    await user.click(screen.getByRole("radio", { name: "Gemini" }));
    await user.click(screen.getByRole("button", { name: "Run in Gemini" }));

    // No tab yet: Gemini would refuse a link this long.
    expect(open).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Use the prompt in Gemini" });
    expect(dialog).toHaveTextContent("Gemini doesn't accept a prompt this long in a link.");
    expect(within(dialog).getByRole("link", { name: /Open Gemini/ })).toHaveAttribute("href", "https://gemini.google.com/app");
    expect(within(dialog).getByRole("link", { name: /Open Gemini/ })).toHaveAttribute("target", "_blank");

    await user.click(within(dialog).getByRole("button", { name: "Download prompt" }));
    expect(created).toHaveLength(1);
    const read = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(created[0]!);
    });
    expect(read).toBe(prompt);

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Use the prompt in Gemini" })).toBeNull();
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  }
});
