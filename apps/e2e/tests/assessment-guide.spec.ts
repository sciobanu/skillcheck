import { expect, test, type APIRequestContext } from "@playwright/test";

const OWNER = "guide-owner@example.test";
const PASSWORD = "correct horse battery";
const TEMPLATE = "Customer Support Associate – Screening";

/** The verification link in the latest email to `to` (the e2e server's mail route). */
async function verificationLink(request: APIRequestContext, to: string): Promise<string> {
  let text = "";
  await expect
    .poll(async () => {
      const res = await request.get(`/__e2e/mail?to=${encodeURIComponent(to)}`);
      const mail = res.ok() ? ((await res.json()) as { subject: string; text: string }) : undefined;
      text = mail?.subject === "Confirm your Vettora email" ? mail.text : "";
      return text;
    })
    .not.toBe("");
  return /https?:\/\/\S+/.exec(text)![0];
}

test("the Assessment tab guides the owner to an AI-made file: view, copy and download the prompt", async ({ page, context, request }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Guide Hiring");
  await page.getByLabel("Your name").fill("Gus Owner");
  await page.getByLabel("Email").fill(OWNER);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await page.goto(await verificationLink(request, OWNER));
  await page.getByRole("link", { name: "Continue" }).click();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /Start from a template/ }).click();
  await page.getByRole("button", { name: `Use template ${TEMPLATE}` }).click();
  await expect(page.getByRole("heading", { name: TEMPLATE, exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Assessment" }).click();

  const guide = page.getByRole("button", { name: /How to create an assessment with an AI assistant/ });
  await expect(guide).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Get the prompt", { exact: true })).toHaveCount(0);

  await guide.click();
  await expect(guide).toHaveAttribute("aria-expanded", "true");
  for (const step of ["Get the prompt", "Paste it in an AI chat", "Answer its questions", "Upload the file"]) {
    await expect(page.getByText(step, { exact: true })).toBeVisible();
  }
  await expect(page.getByText(/\d+ lines · \d+ KB/)).toBeVisible();
  await expect(page.getByText("If the assistant can run code, it checks the file with the checker included in the prompt. Vettora checks it again when you upload it. Review the questions before you use them for hiring.")).toBeVisible();

  const preview = page.locator("#aiguide pre");
  const view = page.getByRole("button", { name: "View", exact: true });
  await view.click();
  await expect(preview).toContainText("# Role");
  expect(((await preview.textContent()) ?? "").startsWith("# Role")).toBe(true);
  await page.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(preview).toHaveCount(0);

  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.getByText("Prompt copied. Paste it as the first message in your AI chat.")).toBeVisible();
  expect((await page.evaluate(() => navigator.clipboard.readText())).startsWith("# Role")).toBe(true);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("vettora-assessment-prompt.md");

  // Run opens the chosen AI chat in a new tab; the chat sites are stubbed, so nothing leaves the test.
  await context.route(/^https:\/\/(chatgpt\.com|claude\.ai|gemini\.google\.com)\//, (r) => r.fulfill({ body: "<title>chat</title>" }));
  const runIn = async (name: string) => {
    await page.getByRole("radio", { name }).check();
    const tab = context.waitForEvent("page");
    await page.getByRole("button", { name: `Run in ${name}` }).click();
    const opened = await tab;
    const url = new URL(opened.url());
    await opened.close();
    return url;
  };
  const claude = await runIn("Claude");
  expect(claude.origin + claude.pathname).toBe("https://claude.ai/new");
  expect(claude.searchParams.get("q")?.startsWith("# Role")).toBe(true);
  await expect(page.getByText("Claude opened in a new tab with the prompt filled in. Press send to start.")).toBeVisible();
  const chatgpt = await runIn("ChatGPT");
  expect(chatgpt.searchParams.get("q")).toBe(claude.searchParams.get("q"));
  expect((await page.evaluate(() => navigator.clipboard.readText())).startsWith("# Role")).toBe(true);

  // Gemini can't take the prompt in a link: Run explains how to upload it as a file instead.
  await page.getByRole("radio", { name: "Gemini" }).check();
  await page.getByRole("button", { name: "Run in Gemini" }).click();
  const dialog = page.getByRole("dialog", { name: "Use the prompt in Gemini" });
  await expect(dialog).toContainText("Gemini doesn't accept a prompt this long in a link.");
  await expect(dialog.getByRole("link", { name: "Open Gemini" })).toHaveAttribute("href", "https://gemini.google.com/app");
  const file = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download prompt" }).click();
  expect((await file).suggestedFilename()).toBe("vettora-assessment-prompt.md");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});
