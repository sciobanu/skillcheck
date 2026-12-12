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

test("the Assessment tab guides the owner to an AI-made file: view and download the prompt, then upload", async ({ page, request }) => {

  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Guide Hiring");
  await page.getByLabel("Your name").fill("Gus Owner");
  await page.getByLabel("Email").fill(OWNER);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  // Nothing but the confirm screen until the email is confirmed.
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.goto(await verificationLink(request, OWNER));
  await page.getByRole("link", { name: "Continue" }).click();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /Start from a template/ }).click();
  await page.getByRole("button", { name: `Use template ${TEMPLATE}` }).click();
  await expect(page.getByRole("heading", { name: TEMPLATE, exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Assessment" }).click();

  const guide = page.getByRole("button", { name: /Create your assessment with AI/ });
  await expect(guide).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Download the prompt", { exact: true })).toHaveCount(0);

  await guide.click();
  await expect(guide).toHaveAttribute("aria-expanded", "true");
  for (const step of ["Download the prompt", "Drop it into your AI chat", "Upload the file it makes"]) {
    await expect(page.getByText(step, { exact: true })).toBeVisible();
  }
  await expect(page.getByText(/\d+ lines · \d+ KB/)).toBeVisible();
  await expect(page.getByText("ChatGPT handles charts and drawings best in the chat.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy", exact: true })).toHaveCount(0);
  // The template's file, with who made the project from it and when (no seconds), in step 3 and in the assessment card.
  await expect(page.getByText(/^Uploaded by Gus Owner at .*\d{1,2}:\d{2}( [AP]M)?$/)).toHaveCount(2);
  await expect(page.locator("#aiguide").getByText("customer-support.json")).toBeVisible();
  await page.locator("#aiguide").screenshot({ path: "test-results/assessment-guide.png" });

  const preview = page.locator("#aiguide pre");
  const view = page.getByRole("button", { name: "View", exact: true });
  await view.click();
  await expect(preview).toContainText("# Role");
  expect(((await preview.textContent()) ?? "").startsWith("# Role")).toBe(true);
  await page.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(preview).toHaveCount(0);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("vettora-assessment-prompt.md");

  // "Upload below" brings the drop zone into view and focuses its button.
  await page.getByRole("button", { name: "Upload below" }).click();
  await expect(page.locator("#upload-assessment button")).toBeFocused();
});
