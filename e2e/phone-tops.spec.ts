import { expect, test } from "@playwright/test";

/**
 * A phone's first screen must show the thing the page is for, not only headings and filters.
 * Each limit is the furthest down (in px) the first price, card or table row may start.
 */
const FIRST: [path: string, selector: string, limit: number][] = [
  ["/", '[data-widget="indices"] a', 620],
  ["/broker-settings?tab=brokers", 'section[aria-labelledby="broker-directory-title"] li', 340],
  ["/screener", "tbody tr", 440],
  ["/option-chain", "table.chain-density thead", 540],
  ["/watchlist", 'main ul[aria-label^="Watchlist"] li', 340],
  ["/oi-analysis", "main >> text=/^Resistance$/i", 340],
  ["/max-pain-pcr", "main >> text=/^Max pain payout curve$/i", 380],
  ["/strategy-builder", "main >> text=/^You make money if NIFTY/", 380],
  ["/strategy-builder", "main button:has-text('Paper trade')", 620],
  ["/calculators", "main button:has-text('What will this trade cost me?')", 200],
  ["/futures", "main >> text=/^Trades/", 380],
  ["/paper-trading", "main >> text=/^Paper account value$/i", 260],
  ["/journal", "main >> text=/^Net P&L/i", 400],
];

test.beforeEach(async ({ page }, info) => {
  test.skip(!/mobile/i.test(info.project.name), "phones only");
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):(4002|4999)\//, (route) => route.abort("connectionrefused"));
});

for (const [path, selector, limit] of FIRST) {
  test(`${path} (${selector}) shows its content on the first phone screen`, async ({ page }) => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const first = page.locator(selector).first();
    await expect(first).toBeVisible();
    await expect.poll(async () => (await first.boundingBox())?.y ?? Infinity).toBeLessThan(limit);
  });
}
