import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const OWNER = "owner@example.test";
const CANDIDATE = "bea@example.test";
const PASSWORD = "correct horse battery";
const TEMPLATE = "Customer Support Associate – Screening";

type Mail = { subject: string; text: string };

/** Waits for the latest email to `to` to have a subject matching `subject` (the e2e server's mail route). */
async function mailTo(request: APIRequestContext, to: string, subject: RegExp): Promise<Mail> {
  let mail: Mail | undefined;
  await expect
    .poll(async () => {
      const res = await request.get(`/__e2e/mail?to=${encodeURIComponent(to)}`);
      mail = res.ok() ? ((await res.json()) as Mail) : undefined;
      return mail?.subject ?? "";
    })
    .toMatch(subject);
  return mail!;
}

const linkIn = (text: string) => /https?:\/\/\S+/.exec(text)![0];

/** The status pill in a candidate's row on the Candidates page. */
const statusOf = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name }).getByTestId("status");

test("a company signs up, invites a candidate who takes the test, and decides", async ({ page, browser, request }) => {
  test.setTimeout(60_000);
  let projectUrl = "";

  await test.step("sign up", async () => {
    await page.goto("/signup");
    await page.getByLabel("Company name").fill("Acme Hiring");
    await page.getByLabel("Your name").fill("Ana Owner");
    await page.getByLabel("Email").fill(OWNER);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Repeat password").fill(PASSWORD);
    await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
    await page.getByRole("button", { name: "Create account" }).click();
    // Nothing but the confirm screen until the email is confirmed.
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  });

  await test.step("open the verification link", async () => {
    const mail = await mailTo(request, OWNER, /^Confirm your Vettora email$/);
    await page.goto(linkIn(mail.text));
    await expect(page.getByText("Your email is verified.")).toBeVisible();
    await page.getByRole("link", { name: "Continue" }).click();
    await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Verify your email.")).toHaveCount(0);
  });

  await test.step("copy the Customer support template", async () => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
    await page.getByRole("button", { name: "New project" }).click();
    const toggle = page.getByRole("button", { name: /Start from a template/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("button", { name: `Use template ${TEMPLATE}` })).toHaveCount(0);
    await toggle.click();
    await page.getByRole("button", { name: `Use template ${TEMPLATE}` }).click();
    await expect(page.getByRole("heading", { name: TEMPLATE, exact: true })).toBeVisible();
    projectUrl = page.url();
  });

  await test.step("activate the project from the All projects list", async () => {
    // A template project starts ready; only an active one takes invitations.
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
    await page.getByRole("button", { name: `Activate ${TEMPLATE}` }).click();
    await expect(page.getByText("Project activated")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Active · 1" })).toBeVisible();
  });

  await test.step("add Bea Lane and invite her", async () => {
    await page.getByRole("link", { name: "Candidates" }).click();
    await page.getByRole("button", { name: "New candidate" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Full name").fill("Bea Lane");
    await dialog.getByLabel("Email").fill(CANDIDATE);
    await dialog.getByRole("checkbox", { name: TEMPLATE }).check();
    // Manual start is the default: the link stays closed until someone on the team presses Start.
    await expect(dialog.getByRole("radio", { name: /Manual start/ })).toBeChecked();
    await page.screenshot({ path: "test-results/start-invite-dialog.png", fullPage: true });
    // Dialogs and cards are white on the grey page (light scheme).
    expect(await dialog.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 255, 255)");
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(statusOf(page, "Bea Lane")).toHaveText("Waiting for start");
  });

  await test.step("Bea takes the test from her email", async () => {
    const mail = await mailTo(request, CANDIDATE, /^Acme Hiring invited you to an assessment$/);
    const context = await browser.newContext();
    const bea = await context.newPage();
    expect(mail.text).toContain("The hiring team will tell you when you can begin.");
    await bea.goto(linkIn(mail.text));
    await expect(bea.getByRole("heading", { name: "The hiring team will start your assessment" })).toBeVisible();
    await expect(bea.getByRole("button", { name: "Begin assessment" })).toHaveCount(0);
    await bea.screenshot({ path: "test-results/start-waiting-manual.png", fullPage: true });

    // The owner starts it from the candidate list; Bea refreshes.
    await page.getByRole("button", { name: "Actions for Bea Lane" }).click();
    await page.getByRole("menuitem", { name: "Start" }).click();
    await page.screenshot({ path: "test-results/start-confirm.png" });
    await page.getByRole("dialog", { name: "Start the assessment" }).getByRole("button", { name: "Start" }).click();
    await expect(page.getByText("Started. Bea can begin now.")).toBeVisible();
    await expect(statusOf(page, "Bea Lane")).toHaveText("Invited");
    await bea.reload();
    await expect(bea.getByLabel("Candidate name")).toHaveValue("Bea Lane");
    const progress = bea.getByText(/^Section 1 of \d+$/);
    await test.step("on a 360 px phone the intro and the test page don't scroll sideways", async () => {
      const desktop = bea.viewportSize()!;
      const width = () => bea.evaluate(() => document.scrollingElement!.scrollWidth);
      await bea.setViewportSize({ width: 360, height: 740 });
      expect(await width()).toBeLessThanOrEqual(360);
      await bea.getByRole("checkbox", { name: /I have read the privacy notice/ }).check();
      await bea.getByRole("button", { name: "Begin assessment" }).click();
      await expect(progress).toBeVisible();
      expect(await width()).toBeLessThanOrEqual(360);
      await bea.screenshot({ path: "test-results/test-360.png" });
      await bea.setViewportSize(desktop);
    });

    await expect(progress).toBeVisible();
    const count = Number(/of (\d+)/.exec((await progress.textContent()) ?? "")?.[1]);
    expect(count).toBeGreaterThan(1);
    // Reloading the page is recorded as closing it and opening the test again.
    const reopened = bea.waitForRequest((r) => r.url().endsWith("/events") && (r.postData() ?? "").includes('"reopen"'));
    await bea.reload();
    await reopened;
    await expect(progress).toBeVisible();
    for (let i = 1; i <= count; i++) {
      const last = i === count;
      await expect(bea.getByText(`Section ${i} of ${count}`)).toBeVisible();
      if (i === 1) {
        // Selecting a question's text with the mouse (a triple click) is recorded as "select".
        const selected = bea.waitForRequest((r) => r.url().endsWith("/events") && (r.postData() ?? "").includes('"select"'));
        await bea.locator("#q-0 legend .pre").click({ clickCount: 3 });
        expect((await bea.evaluate(() => document.getSelection()?.toString().trim() ?? "")).length).toBeGreaterThanOrEqual(20);
        await selected;
      }
      await bea.locator("#q-0 input").first().check();
      await expect(bea.getByRole("button", { name: "Question 1, answered" })).toBeVisible();
      await bea.getByRole("button", { name: last ? "Submit assessment" : "Next section" }).click();
      if (last) {
        // A slow submit: the page is covered by a spinner until the server answers.
        await bea.route("**/submit", async (route) => {
          await new Promise((r) => setTimeout(r, 1500));
          await route.continue();
        });
      }
      await bea.getByRole("dialog").getByRole("button", { name: last ? "Submit" : "Next section" }).click();
      if (!last) await expect(bea.getByRole("dialog")).toHaveCount(0); // the dialog fades out
      if (last) {
        await expect(bea.getByRole("status").filter({ hasText: "Submitting your answers…" })).toBeVisible();
        await expect(bea.getByRole("button", { name: "Submit assessment" })).toBeDisabled();
        await bea.waitForTimeout(300); // after the fade-in
        await bea.screenshot({ path: "test-results/submit-busy.png" });
      }
    }
    await expect(bea.getByRole("heading", { name: "Thank you, Bea!" })).toBeVisible();
    await context.close();
  });

  await test.step("the admin sees her submission to review", async () => {
    await page.goto("/app/candidates");
    await expect(statusOf(page, "Bea Lane")).toHaveText(/^To review · \d+\/\d+$/);
  });

  await test.step("the admin advances her from the project's Evaluations tab", async () => {
    await page.goto(projectUrl);
    await page.getByRole("tab", { name: "Evaluations" }).click();
    await page.getByRole("row").filter({ hasText: "Bea Lane" }).click();
    await expect(page.getByRole("heading", { name: "Bea Lane", exact: true })).toBeVisible();
    const activity = page.getByTestId("activity-card");
    expect(await activity.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 255, 255)");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => activity.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe("rgb(255, 255, 255)");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(activity.getByText("Closed or reloaded the page")).toBeVisible();
    await expect(activity.getByText("Opened the test again")).toBeVisible();
    await expect(activity.getByText(/selected text 1 time\.$/)).toBeVisible();
    await expect(activity.getByText("Selected text · section A")).toBeVisible();
    await expect(activity.getByText("Copy, paste or select")).toBeVisible();
    await activity.screenshot({ path: "test-results/activity-select.png" });
    // Colours written with light-dark() survive the production build (the chart card has its border and fill).
    const chart = page.getByRole("figure", { name: /^Points by section/ });
    expect(await chart.evaluate((e) => getComputedStyle(e).borderTopStyle)).toBe("solid");
    expect(await chart.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
    // On a 360 px phone the bars keep a usable length.
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await chart.locator(".ch-fill").first().evaluate((e) => e.parentElement!.getBoundingClientRect().width)).toBeGreaterThanOrEqual(120);
    await page.setViewportSize(desktop);
    // The radio itself is hidden under its segment; a person clicks the label.
    await page.getByRole("radiogroup", { name: "Decision" }).locator("label", { hasText: "Advance" }).click();
    await expect(page.getByRole("radio", { name: "Advance" })).toBeChecked();
    await page.getByLabel("Notes for the hiring team").fill("Clear writing; invite her to an interview.");
    await page.getByRole("button", { name: "Save decision" }).click();
    await expect(page.getByText(/^Last saved .+ by .+\.$/)).toBeVisible();
  });

  await test.step("the candidate shows as advanced", async () => {
    await page.goto("/app/candidates");
    await expect(statusOf(page, "Bea Lane")).toHaveText("Advanced");
  });

  await test.step("the submission email reached the owner", async () => {
    const mail = await mailTo(request, OWNER, new RegExp(`^Bea Lane submitted ${TEMPLATE}$`));
    expect(mail.text).toContain("/app/evaluations/");
  });
});
