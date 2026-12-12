import { readFileSync } from "node:fs";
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
  // A file that breaks a rule: the dialog says which step failed and why.
  await page.locator('input[type="file"]').setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ title: "Broken", totalTimeMinutes: 0, sections: [], extra: true })),
  });
  const failed = page.getByRole("dialog", { name: "This file can't be used" });
  await expect(failed.getByText(/problems to fix/)).toBeVisible();
  await page.screenshot({ path: "test-results/upload-failed.png" });
  await failed.getByRole("button", { name: "Close" }).click();

  // A drawing that passes the format check but that the browser can't draw (a tag left open): refused, not saved.
  const file = JSON.parse(readFileSync(FILE, "utf8")) as { sections: { questions: { id: string; figure?: { type: string; svg: string } }[] }[] };
  const q = file.sections.flatMap((s) => s.questions).find((x) => x.figure?.type === "svg")!;
  q.figure!.svg = q.figure!.svg.replace("</svg>", "<g></svg>");
  await page.locator('input[type="file"]').setInputFiles({ name: "open-tag.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  const refused = page.getByRole("dialog", { name: "This file can't be used" });
  await expect(refused.getByText("This test is not compatible with Vettora: some drawings can't be shown on this platform.")).toBeVisible();
  await expect(refused.getByText(`Question ${q.id}: the drawing can't be shown.`)).toBeVisible();
  await expect(refused.locator('[data-step="fail"]')).toHaveText("Checking the visuals: failed");
  await page.screenshot({ path: "test-results/upload-not-compatible.png" });
  await refused.getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("Upload the assessment")).toBeVisible(); // nothing was saved

  // Slow the save down so the progress can be seen.
  await page.route("**/api/projects/*/assessment", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  // Each drawing is shown in the preview for a moment (about 100 ms) while it is checked: watched from before the upload.
  // The drawing is on screen for only about 100 ms: the page records its size inside the preview box the frame after it appears.
  await page.evaluate(() => {
    const w = window as unknown as { shown: string[] };
    w.shown = [];
    new MutationObserver(() => {
      const img = document.querySelector<HTMLImageElement>("[role=dialog] figure img");
      if (!img || img.dataset.seen) return;
      img.dataset.seen = "1";
      requestAnimationFrame(() => {
        const r = img.getBoundingClientRect();
        const box = img.parentElement!.getBoundingClientRect();
        w.shown.push(`${img.complete && r.width > 0 && r.height > 0 && r.height <= box.height ? "inside" : "broken"} ${img.closest("figure")?.textContent}`);
      });
    }).observe(document.body, { subtree: true, childList: true });
  });
  await page.locator('input[type="file"]').setInputFiles(FILE);
  const checking = page.getByRole("dialog", { name: "Checking your file" });
  await expect.poll(() => page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual([expect.stringMatching(/^inside Drawing 1 of 1 · Question /)]);
  await expect(checking.getByText("Saving the assessment: in progress")).toBeAttached();
  await page.screenshot({ path: "test-results/upload-checking.png" });
  const ready = page.getByRole("dialog", { name: "Your assessment is ready" });
  await expect(ready.getByText("2 visual questions")).toBeVisible();
  await page.screenshot({ path: "test-results/upload-ready.png" });
  await expect(page.getByText(/Uploaded “NEMT Dispatcher - Graphics Test”: 3 questions/)).toBeAttached();
  await ready.getByRole("button", { name: "Later" }).click();
  await page.unroute("**/api/projects/*/assessment");

  await page.getByRole("tab", { name: "Assessment" }).click();
  await page.getByRole("button", { name: "Questions and answers" }).click();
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
