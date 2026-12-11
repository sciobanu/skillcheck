import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const OWNER = "states-owner@example.test";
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

const rowOf = (page: Page) => page.getByRole("row").filter({ hasText: TEMPLATE });
const stateOf = (page: Page) => rowOf(page).locator(".st");

/** Picks `action` in the row's ⋮ menu and confirms it in the dialog. */
async function fromMenu(page: Page, action: string) {
  await page.getByRole("button", { name: `More actions for ${TEMPLATE}` }).click();
  await page.getByRole("menuitem", { name: action }).click();
  const dialog = page.getByRole("dialog", { name: `${action} project` });
  await expect(dialog).toContainText(`${action} “${TEMPLATE}”?`);
  await dialog.getByRole("button", { name: action }).click();
}

test("an owner moves a project through its states from the All projects list", async ({ page, request }) => {
  await test.step("sign up and copy a template", async () => {
    await page.goto("/signup");
    await page.getByLabel("Company name").fill("States Hiring");
    await page.getByLabel("Your name").fill("Sam Owner");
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
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
    await expect(page.getByText("No active projects. Activate a ready project from the list below.")).toBeVisible();
    await page.locator("summary", { hasText: "All projects" }).click();
    await expect(stateOf(page)).toHaveText("Ready");
  });

  await test.step("activate from the list", async () => {
    await page.getByRole("button", { name: `Activate ${TEMPLATE}` }).click();
    await expect(page.getByText("Project activated")).toBeVisible();
    await expect(stateOf(page)).toHaveText("Active");
    await expect(page.getByRole("heading", { name: "Active · 1" })).toBeVisible();
  });

  await test.step("suspend through the menu, then resume", async () => {
    await fromMenu(page, "Suspend");
    await expect(page.getByText("Project suspended")).toBeVisible();
    await expect(stateOf(page)).toHaveText("Suspended");
    await expect(page.getByRole("heading", { name: "Active · 0" })).toBeVisible();

    await page.getByRole("button", { name: `Resume ${TEMPLATE}` }).click();
    await expect(page.getByText("Project resumed")).toBeVisible();
    await expect(stateOf(page)).toHaveText("Active");
  });

  await test.step("delete, then restore", async () => {
    await fromMenu(page, "Archive");
    await expect(page.getByText("Project archived")).toBeVisible();
    await expect(stateOf(page)).toHaveText("Archived");

    await fromMenu(page, "Delete");
    await expect(page.getByText("Project deleted. You can restore it for 30 days.")).toBeVisible();
    await expect(stateOf(page)).toHaveText("Deleted");
    await expect(rowOf(page).getByText(/^Erased for good on \d{1,2} \w{3} \d{4}$/)).toBeVisible();
    await expect(rowOf(page).getByRole("link")).toHaveCount(0);

    await page.getByRole("button", { name: `Restore ${TEMPLATE}` }).click();
    await expect(page.getByText("Project restored")).toBeVisible();
    await expect(stateOf(page)).toHaveText("Archived");
    await expect(rowOf(page).getByRole("link", { name: TEMPLATE })).toBeVisible();
  });

  await test.step("suspend from the project page header, see the banner, resume", async () => {
    await rowOf(page).getByRole("link", { name: TEMPLATE }).click();
    await expect(page.getByRole("heading", { name: TEMPLATE, exact: true })).toBeVisible();
    await expect(page.locator(".ph .st")).toHaveText("Archived");
    await expect(page.getByText(/^Archived on \d{1,2} \w{3} \d{4}\. Results stay readable/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit project" })).toHaveCount(0);

    await page.getByRole("button", { name: "Reactivate" }).click();
    await expect(page.getByText("Project reactivated")).toBeVisible();
    await expect(page.locator(".ph .st")).toHaveText("Active");

    await page.getByRole("button", { name: "More project actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
    await page.getByRole("menuitem", { name: "Suspend" }).click();
    await page.getByRole("dialog", { name: "Suspend project" }).getByRole("button", { name: "Suspend" }).click();
    await expect(page.getByText("Project suspended")).toBeVisible();
    await expect(page.locator(".ph .st")).toHaveText("Suspended");
    await expect(page.getByText(/^Suspended on \d{1,2} \w{3} \d{4}\. Candidates who open their link see that the test is paused/)).toBeVisible();

    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByText("Project resumed")).toBeVisible();
    await expect(page.locator(".ph .st")).toHaveText("Active");
    await expect(page.getByText(/^Suspended on /)).toHaveCount(0);
  });
});
