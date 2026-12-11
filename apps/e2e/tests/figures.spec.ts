import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const OWNER = "fig-owner@example.test";
const PASSWORD = "correct horse battery";
const FILE = fileURLToPath(new URL("../../../packages/engine/test/fixtures-figures/valid/chart-and-svg.json", import.meta.url));

test("an assessment with a chart and a drawing uploads, and the preview shows both", async ({ page, request }) => {
  test.setTimeout(60_000);
  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Figure Hiring");
  await page.getByLabel("Your name").fill("Fay Owner");
  await page.getByLabel("Email").fill(OWNER);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "I accept the data-processing agreement on behalf of my company." }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  let text = "";
  await expect
    .poll(async () => {
      const res = await request.get(`/__e2e/mail?to=${encodeURIComponent(OWNER)}`);
      text = res.ok() ? ((await res.json()) as { text: string }).text : "";
      return text;
    })
    .not.toBe("");
  await page.goto(/https?:\/\/\S+/.exec(text)![0]);
  await page.getByRole("link", { name: "Continue" }).click();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Dispatcher graphics");
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await page.locator('input[type="file"]').setInputFiles(FILE);
  await expect(page.getByText(/Uploaded “NEMT Dispatcher - Graphics Test”: 3 questions/)).toBeVisible();

  await page.getByRole("tab", { name: "Assessment" }).click();
  await page.locator("summary", { hasText: "Questions and answers" }).click();
  await expect(page.getByRole("img", { name: /A map with the depot/ })).toBeVisible();
  await expect(page.locator("figcaption", { hasText: "Trips per day, week 49" })).toBeVisible();
  await page.screenshot({ path: "test-results/figures-assessment.png", fullPage: true });

  await page.getByRole("link", { name: "Preview test" }).click();
  await page.getByRole("button", { name: "Begin assessment" }).click();
  const map = page.getByRole("img", { name: /A map with the depot/ });
  await expect(map).toBeVisible();
  // The drawing loaded as an image (a broken one has no natural size).
  await expect.poll(() => map.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator(".fig-val")).toHaveCount(10);
  await page.screenshot({ path: "test-results/figures-preview.png", fullPage: true });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: "test-results/figures-preview-dark.png", fullPage: true });
});
