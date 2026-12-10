import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";

const PASSWORD = "correct horse battery";
const OWNER = "members-owner@example.test";
const ADMIN = "members-admin@example.test";
const MEMBER = "members-member@example.test";

/** The link in the latest email to `to` (the e2e server's mail route). */
async function linkTo(request: APIRequestContext, to: string): Promise<string> {
  let text = "";
  await expect
    .poll(async () => {
      const res = await request.get(`/__e2e/mail?to=${encodeURIComponent(to)}`);
      text = res.ok() ? ((await res.json()) as { text: string }).text : "";
      return text;
    })
    .not.toBe("");
  return /https?:\/\/\S+/.exec(text)![0];
}

/** A new browser context in which `email` accepts the invitation sent to them and lands in the app. */
async function joinAs(browser: Browser, request: APIRequestContext, email: string, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(await linkTo(request, email));
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await page.goto("/app/members");
  await expect(page.getByRole("heading", { name: "Members", exact: true })).toBeVisible();
  return page;
}

const rowOf = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name });
const menuOf = (page: Page, name: string) => page.getByRole("button", { name: `Actions for ${name}` });
const itemsOf = async (page: Page, name: string) => {
  await menuOf(page, name).click();
  const items = await page.getByRole("menuitem").allTextContents();
  await page.keyboard.press("Escape");
  return items;
};

test("owner, admin and member see different things on the members page and in settings", async ({ page, browser, request }) => {
  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Members Hiring");
  await page.getByLabel("Your name").fill("Olga Owner");
  await page.getByLabel("Email").fill(OWNER);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await page.goto(await linkTo(request, OWNER));
  await page.getByRole("link", { name: "Continue" }).click();

  await page.goto("/app/members");
  for (const email of [ADMIN, MEMBER]) {
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText(`Invitation sent to ${email}.`)).toBeVisible();
  }
  const adminPage = await joinAs(browser, request, ADMIN, "Ana Admin");
  const memberPage = await joinAs(browser, request, MEMBER, "Max Member");

  await test.step("the owner sees roles and dates, and has no menu on their own row", async () => {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Members · 3" })).toBeVisible();
    await expect(page.getByText("People who can manage projects and candidates in Members Hiring.")).toBeVisible();
    await expect(rowOf(page, "Olga Owner")).toContainText("(you)");
    await expect(rowOf(page, "Olga Owner")).toContainText("Owner");
    await expect(rowOf(page, "Ana Admin")).toContainText("Member");
    await expect(rowOf(page, "Olga Owner")).toContainText(/\d{1,2} [A-Z][a-z]{2} \d{4}/);
    await expect(menuOf(page, "Olga Owner")).toHaveCount(0);
    expect(await itemsOf(page, "Ana Admin")).toEqual(["Make admin", "Make owner", "Remove"]);
  });

  await test.step("the owner makes Ana an admin", async () => {
    await menuOf(page, "Ana Admin").click();
    await page.getByRole("menuitem", { name: "Make admin" }).click();
    await expect(page.getByText("Ana Admin is now an admin.")).toBeVisible();
    await expect(rowOf(page, "Ana Admin")).toContainText("Admin");
    expect(await itemsOf(page, "Ana Admin")).toEqual(["Make member", "Make owner", "Remove"]);
  });

  await test.step("an admin can promote a member and remove them, and edits settings", async () => {
    await adminPage.reload();
    await expect(rowOf(adminPage, "Ana Admin")).toContainText("Admin");
    await expect(menuOf(adminPage, "Olga Owner")).toHaveCount(0);
    expect(await itemsOf(adminPage, "Max Member")).toEqual(["Make admin", "Remove"]);
    await adminPage.goto("/app/settings");
    await expect(adminPage.getByLabel("Organization name")).toBeEnabled();
    await expect(adminPage.getByText("Only admins can change these settings.")).toHaveCount(0);
    await expect(adminPage.getByRole("heading", { name: "Delete organization" })).toHaveCount(0);
  });

  await test.step("a member can only leave, and sees settings read-only", async () => {
    await expect(menuOf(memberPage, "Olga Owner")).toHaveCount(0);
    await expect(menuOf(memberPage, "Ana Admin")).toHaveCount(0);
    expect(await itemsOf(memberPage, "Max Member")).toEqual(["Leave"]);
    await memberPage.goto("/app/settings");
    await expect(memberPage.getByText("Only admins can change these settings.")).toBeVisible();
    await expect(memberPage.getByLabel("Organization name")).toBeDisabled();
  });

  await test.step("the owner sees the delete section", async () => {
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Delete organization" })).toBeVisible();
  });
});
