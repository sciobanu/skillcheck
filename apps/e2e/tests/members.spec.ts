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
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("button", { name: "Join" }).click();
  // Joining doesn't confirm the address (an invitation link can be copied): the confirmation email does.
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await page.goto(await linkTo(request, email));
  await page.getByRole("link", { name: "Continue" }).click();
  await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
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
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  // Nothing but the confirm screen until the email is confirmed.
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.goto(await linkTo(request, OWNER));
  await page.getByRole("link", { name: "Continue" }).click();

  await page.goto("/app/members");
  for (const email of [ADMIN, MEMBER]) {
    await page.getByRole("button", { name: "Invite member" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText(`Invitation sent to ${email}`)).toBeVisible();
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
    await memberPage.getByRole("button", { name: "Invite member" }).click();
    await expect(memberPage.getByRole("dialog").getByText("They join as a member.")).toBeVisible();
    await expect(memberPage.getByRole("radio")).toHaveCount(0);
    await memberPage.getByRole("button", { name: "Cancel" }).click();
    await memberPage.goto("/app/settings");
    await expect(memberPage.getByText("Only admins can change these settings.")).toBeVisible();
    await expect(memberPage.getByLabel("Organization name")).toBeDisabled();
  });

  await test.step("the owner sees the delete section", async () => {
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Danger area" })).toBeVisible();
  });

  await test.step("on a 320 px phone the settings headings and switches don't overlap", async () => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.getByRole("button", { name: "Security" }).click();
    // Squeezed below its content, an element's text or track spills over its neighbours.
    const spills = (l: ReturnType<Page["getByText"]>) => l.evaluate((e) => e.scrollWidth > e.clientWidth + 1);
    expect(await spills(page.getByRole("button", { name: "Security" }).getByText("Security", { exact: true }))).toBe(false);
    expect(await spills(page.getByRole("heading", { name: "Your notifications" }))).toBe(false);
    expect(await spills(page.locator("label").filter({ has: page.getByRole("switch", { name: "Require two-step verification" }) }))).toBe(false);
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(320);
  });
});

test("invitations: dialog, list, not sent, expired, cancel and the join page", async ({ page, browser, request }) => {
  const owner = "invites-owner@example.test";
  const invitee = "invites-lena@example.test";
  const failing = "invites-tom@example.test";
  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Invites Hiring");
  await page.getByLabel("Your name").fill("Olga Owner");
  await page.getByLabel("Email").fill(owner);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  // Nothing but the confirm screen until the email is confirmed.
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.goto(await linkTo(request, owner));
  await page.getByRole("link", { name: "Continue" }).click();
  await page.goto("/app/members");
  await expect(page.getByRole("heading", { name: /Invitations/ })).toHaveCount(0);

  await test.step("the dialog has role cards with Member preselected and the 7-day line", async () => {
    await page.getByRole("button", { name: "Invite member" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("radio", { name: /Member/ })).toBeChecked();
    await expect(dialog.getByRole("radio", { name: /Admin/ })).not.toBeChecked();
    await expect(dialog.getByText(/The link works for 7 days, until \d{1,2} [A-Z][a-z]{2} \d{4}\./)).toBeVisible();
    await dialog.getByLabel("Email").fill(invitee);
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText(`Invitation sent to ${invitee}`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  });

  await test.step("the list shows email, role, sender and expiry", async () => {
    await expect(page.getByRole("heading", { name: "Invitations · 1" })).toBeVisible();
    const row = rowOf(page, invitee);
    await expect(row).toContainText("Member");
    await expect(row).toContainText(/Invited \d{1,2} [A-Z][a-z]{2} \d{4}/);
    await expect(row).toContainText("by Olga Owner");
    await expect(row).toContainText(/in [67] days/);
  });

  await test.step("the join page names the organization, the inviter and the role, with the email read-only", async () => {
    const guest = await (await browser.newContext()).newPage();
    await guest.goto(await linkTo(request, invitee));
    await expect(guest.getByText(/Olga Owner invited you to join\s+Invites Hiring\s+as a member\./)).toBeVisible();
    await expect(guest.getByLabel("Email")).toHaveValue(invitee);
    await expect(guest.getByLabel("Email")).toHaveAttribute("readonly", "");
    await guest.context().close();
  });

  await test.step("an error shows inside the dialog and keeps the email", async () => {
    await page.getByRole("button", { name: "Invite member" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Email").fill(owner);
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByLabel("Email")).toHaveValue(owner);
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  await test.step("a failed email keeps the invitation as Not sent", async () => {
    await request.post("/__e2e/mail-fail?on=1");
    await page.getByRole("button", { name: "Invite member" }).click();
    await page.getByRole("dialog").getByLabel("Email").fill(failing);
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await request.post("/__e2e/mail-fail?on=0");
    await expect(page.getByText("Invitation saved, but the email couldn't be sent. Resend it or copy the link and send it yourself.")).toBeVisible();
    await expect(rowOf(page, failing)).toContainText("Not sent");
    await expect(rowOf(page, failing).getByRole("button", { name: "Resend" })).toBeVisible();
  });

  await test.step("resending a not-sent invitation sends it", async () => {
    await rowOf(page, failing).getByRole("button", { name: "Resend" }).click();
    await expect(page.getByText(`Invitation sent to ${failing}`)).toBeVisible();
    await expect(rowOf(page, failing)).not.toContainText("Not sent");
  });

  await test.step("an expired invitation shows the pill and Resend", async () => {
    await request.post(`/__e2e/expire-invitation?email=${encodeURIComponent(invitee)}`);
    await page.reload();
    const row = rowOf(page, invitee);
    await expect(row).toContainText(/Expired \d{1,2} [A-Z][a-z]{2}/);
    await expect(row.getByRole("button", { name: "Resend" })).toBeVisible();
  });

  await test.step("cancelling removes the row and kills the link", async () => {
    const link = await linkTo(request, failing);
    await page.getByRole("button", { name: `More actions for ${failing}` }).click();
    await page.getByRole("menuitem", { name: "Cancel invitation" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel invitation" }).click();
    await expect(rowOf(page, failing)).toHaveCount(0);
    const guest = await (await browser.newContext()).newPage();
    await guest.goto(link);
    await expect(guest.getByText("This invitation is no longer valid.")).toBeVisible();
    await expect(guest.getByRole("link", { name: "Sign in" })).toBeVisible();
    await guest.context().close();
  });
});
