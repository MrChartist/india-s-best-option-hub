import { expect, test } from "@playwright/test";

/** Trading and portfolio pages: the headline comes first and the main job can be done on a phone. */
test("a position can be added, resized and opened for closing", async ({ page }, info) => {
  await page.goto("/position-tracker");
  await page.getByRole("button", { name: /Add your first position/ }).click();
  await page.getByLabel("Strike").fill("24300");
  await page.getByLabel(/Entry price/).fill("150");
  await page.locator("form button[type=submit]").click();
  await expect(page.getByText("Net MTM", { exact: true })).toBeVisible();
  if (info.project.name === "mobile") {
    await page.getByRole("button", { name: /^NIFTY 24,300 CE/ }).click();
    await page.getByRole("button", { name: /One lot more/ }).click();
    await expect(page.getByRole("button", { name: /2 × 65/ })).toBeVisible();
  }
  await page.getByRole("button", { name: /^Close NIFTY 24300 CE/ }).click();
  await expect(page.getByRole("dialog").getByLabel(/Exit price/)).toBeVisible();
});

test("paper trading leads with the account value and opens a ticket", async ({ page }, info) => {
  await page.goto("/paper-trading");
  await expect(page.getByText("Paper account value")).toBeInViewport();
  if (info.project.name === "mobile") {
    await page.getByRole("button", { name: "Sell", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Paper order" })).toBeVisible();
  }
});

test("no page in this group scrolls sideways", async ({ page }) => {
  for (const path of ["/position-tracker", "/paper-trading", "/journal", "/alerts", "/orders", "/one-cliq"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});
