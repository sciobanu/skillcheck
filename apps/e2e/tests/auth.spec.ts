import { expect, test } from "@playwright/test";

test("sign-in page shows the brand panel headline and the form", async ({ page }) => {
  await page.goto("/signin");
  await expect(page.getByText("Timed skill assessments")).toBeVisible();
  await expect(page.getByText("for the people you hire.")).toBeVisible();
  await expect(page.getByText("Free during early access")).toBeVisible();
  await expect(page.getByText("Tailored tests with your favorite AI tool", { exact: true })).toBeVisible();
  await expect(page.getByText("The server keeps the time", { exact: true })).toBeVisible();
  await expect(
    page.getByText("No card needed. Up to 25 candidates a month while Vettora is in early access, plus other freebies for you along the way."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
});

test("at 390 px the form is visible without scrolling past the brand panel", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signin");
  await expect(page.getByRole("img", { name: "Vettora" })).toBeVisible();
  await expect(page.getByText("Timed skill assessments")).toBeHidden();
  const email = await page.getByLabel("Email").boundingBox();
  expect(email).not.toBeNull();
  expect(email!.y + email!.height).toBeLessThanOrEqual(844);
});

test("at 820 px the brand panel shrinks to a header and the form shows first", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1040 });
  await page.goto("/signin");
  await expect(page.getByRole("img", { name: "Vettora" })).toBeVisible();
  await expect(page.getByText("Timed skill assessments")).toBeHidden();
  const email = await page.getByLabel("Email").boundingBox();
  expect(email).not.toBeNull();
  expect(email!.y + email!.height).toBeLessThanOrEqual(1040);
});

test("at 1024 px the form sits to the right of the brand panel", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/signin");
  const headline = await page.getByText("Timed skill assessments").boundingBox();
  const email = await page.getByLabel("Email").boundingBox();
  expect(headline).not.toBeNull();
  expect(email).not.toBeNull();
  expect(email!.x).toBeGreaterThanOrEqual(headline!.x + headline!.width);
});

test("a candidate link's state card fits a 360 px phone without sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/a/not-a-real-link");
  await expect(page.getByTestId("state-card").getByRole("alert")).toBeVisible();
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(360);
});
