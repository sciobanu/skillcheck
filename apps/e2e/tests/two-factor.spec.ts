import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { totpAt } from "../../api/src/auth/totp.js";

const PASSWORD = "correct horse battery";
const OWNER = "tf-owner@example.test";
const MEMBER = "tf-member@example.test";
const STEP = 30_000;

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

/** Runs the setup on the page (dialog or full page): scan (reads the key), confirm, backup codes. */
async function setUp(page: Page, done: string, shot: string): Promise<{ secret: string; codes: string[] }> {
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  const secret = (await page.getByTestId("secret-key").textContent())!.replace(/\s+/g, "");
  await page.screenshot({ path: `test-results/2fa-${shot}-scan.png` });
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Code").fill(totpAt(secret, Date.now()));
  await page.getByRole("button", { name: "Turn on 2FA" }).click();
  const list = page.getByRole("list", { name: "Backup codes" });
  await expect(list.getByRole("listitem")).toHaveCount(10);
  const codes = await list.getByRole("listitem").allTextContents();
  await page.screenshot({ path: `test-results/2fa-${shot}-codes.png` });
  await page.getByRole("checkbox", { name: "I saved my backup codes" }).check();
  await page.getByRole("button", { name: done }).click();
  return { secret, codes };
}

test("2FA: a user turns it on, the owner requires it, a member without it can only set it up, sign-in asks for the code", async ({ page, browser, request }) => {
  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Northwind Hiring");
  await page.getByLabel("Your name").fill("Maya Lind");
  await page.getByLabel("Email").fill(OWNER);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.goto(await linkTo(request, OWNER));
  await page.getByRole("link", { name: "Continue" }).click();

  // A member without 2FA.
  await page.goto("/app/members");
  await page.getByRole("button", { name: "Invite member" }).click();
  await page.getByLabel("Email").fill(MEMBER);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText(`Invitation sent to ${MEMBER}`)).toBeVisible();
  const member = await (await browser.newContext()).newPage();
  await member.goto(await linkTo(request, MEMBER));
  await member.getByLabel("Your name").fill("Lisa Park");
  await member.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await member.getByLabel("Repeat password").fill(PASSWORD);
  await member.getByRole("button", { name: "Join" }).click();
  await expect(member.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await member.goto(await linkTo(request, MEMBER));
  await member.getByRole("link", { name: "Continue" }).click();
  await expect(member.getByRole("navigation", { name: "Main" })).toBeVisible();

  let owner: { secret: string; codes: string[] } = { secret: "", codes: [] };
  await test.step("the reminder, then setup from the profile menu", async () => {
    await page.goto("/app/projects");
    await expect(page.getByText("Please activate 2FA from your profile menu.")).toBeVisible();
    await page.screenshot({ path: "test-results/2fa-banner.png" });
    await page.getByRole("button", { name: /^Account/ }).click();
    await page.screenshot({ path: "test-results/2fa-menu-off.png" });
    await page.getByRole("menuitem", { name: "Two-step verification (2FA): Off" }).click();
    owner = await setUp(page, "Done", "dialog");
    await expect(page.getByText("Please activate 2FA from your profile menu.")).toHaveCount(0);
    await page.getByRole("button", { name: /^Account/ }).click();
    await expect(page.getByRole("menuitem", { name: "Two-step verification (2FA): On" })).toBeVisible();
    await page.screenshot({ path: "test-results/2fa-menu-on.png" });
    await page.keyboard.press("Escape");
  });

  await test.step("the owner requires 2FA with a backup code", async () => {
    await page.goto("/app/settings");
    await page.getByRole("button", { name: "Security" }).click();
    await expect(page.getByText("1 of 2 people have 2FA on")).toBeVisible();
    // Mantine draws the switch track over its visually hidden input, so click the label around it, as a person clicks the track.
    await page.locator("label").filter({ has: page.getByRole("switch", { name: "Require two-step verification" }) }).click();
    const dialog = page.getByRole("dialog", { name: "Require 2FA in Northwind Hiring?" });
    await expect(dialog.getByText("Lisa Park")).toBeVisible();
    await page.screenshot({ path: "test-results/2fa-require-dialog.png" });
    await dialog.getByLabel("Your code, to confirm").fill(owner.codes[0]!);
    await dialog.getByRole("button", { name: "Require 2FA" }).click();
    await expect(page.getByText(/Required since/)).toBeVisible();
    await expect(page.getByText("Blocked until they set it up")).toBeVisible();
    await page.getByRole("heading", { name: "Security" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/2fa-security-card.png" });
  });

  await test.step("the member's open tab can only set up 2FA, then lands back in the app", async () => {
    await member.reload();
    await expect(member.getByRole("heading", { name: "Set up 2FA to continue" })).toBeVisible();
    await expect(member.getByRole("navigation", { name: "Main" })).toHaveCount(0);
    await setUp(member, "Continue to Vettora", "gate");
    await expect(member.getByRole("navigation", { name: "Main" })).toBeVisible();
  });

  await test.step("signing in again asks for the code before anything opens", async () => {
    await page.getByRole("button", { name: /^Account/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.getByLabel("Email").fill(OWNER);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
    await page.screenshot({ path: "test-results/2fa-signin-code.png" });
    // The next 30-second step: the setup's code is spent.
    await page.getByLabel("Code").fill(totpAt(owner.secret, Date.now() + STEP));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });
});
