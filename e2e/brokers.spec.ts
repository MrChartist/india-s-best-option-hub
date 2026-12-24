import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { BROKERS } from "../src/lib/brokerConfig";

/**
 * Broker Settings directory: every catalogued broker, search/filter, capability matrix and the Connect cards,
 * with no horizontal page scroll (the matrix scrolls inside its own frame) at desktop and 375 px.
 */
/** Total in the catalogue, so the test follows new brokers instead of a hard-coded count. */
const TOTAL = BROKERS.length;
const PROXY_URL_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1):(4002|4999)\//;

test.beforeEach(async ({ page }) => {
  await page.route(PROXY_URL_PATTERN, (route) => route.abort("connectionrefused"));
  await page.goto("/broker-settings?tab=brokers", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: new RegExp(`all brokers \\(${TOTAL}\\)`, "i") })).toBeVisible();
});

test("search and filters narrow the capability matrix", async ({ page }) => {
  const status = page.getByRole("status").filter({ hasText: new RegExp(`Showing \\d+ of ${TOTAL} brokers`) });
  await expect(status).toHaveText(`Showing ${TOTAL} of ${TOTAL} brokers`);
  await page.getByRole("radio", { name: "Compare" }).click();
  const matrix = page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Live feed" }) });
  await expect(matrix.getByRole("row")).toHaveCount(TOTAL + 1); // header row + one row per broker

  await page.locator("#broker-search").fill("zerodha");
  await expect(status).toHaveText(`Showing 1 of ${TOTAL} brokers`);
  await expect(matrix.getByRole("row").nth(1)).toContainText("Zerodha (Kite)");
  await expect(matrix.getByRole("row").nth(1)).toContainText("Blocked");

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  // Phones keep these behind the Filters button.
  const more = page.getByRole("button", { name: /^Filters/ });
  if (await more.isVisible()) await more.click();
  await page.locator("#broker-auth").click();
  await page.getByRole("option", { name: "Session login" }).click();
  await expect(status).not.toHaveText(`Showing ${TOTAL} of ${TOTAL} brokers`);

  const hasHorizontalScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(hasHorizontalScroll, "page must not scroll sideways").toBe(false);
});

test("a broker opens as a card with its verification note and sign-in method", async ({ page }) => {
  await page.getByRole("button", { name: /Kotak Securities/ }).click();
  const card = page.locator("#broker-card-kotak");
  await expect(card).toBeVisible();
  await expect(card.getByText(/not yet verified with a live account/i)).toBeVisible();
  await expect(card.getByText(/session login\./i)).toBeVisible();
  const hasHorizontalScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(hasHorizontalScroll, "page must not scroll sideways").toBe(false);
});

test("the directory has no serious accessibility violations", async ({ page }) => {
  const results = await new AxeBuilder({ page }).include("#broker-directory-title").include("section[aria-labelledby='broker-directory-title']").withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});

for (const tab of ["connection", "brokers", "data", "tools"]) {
  test(`the ${tab} tab fits the screen and has no serious accessibility violations`, async ({ page }) => {
    await page.goto(`/broker-settings?tab=${tab}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("tab", { selected: true })).toBeVisible();
    if (tab === "tools") await expect(page.getByText("Option Hub's proxy is not running on this computer.")).toBeVisible();
    const hasHorizontalScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(hasHorizontalScroll, "page must not scroll sideways").toBe(false);
    const results = await new AxeBuilder({ page }).include('[role="tabpanel"][data-state="active"]').withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`)).toEqual([]);
  });
}
