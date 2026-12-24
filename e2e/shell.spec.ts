import { expect, test, type Page } from "@playwright/test";

/** The frame round every page: each control in the top bar, left menu and phone menu does its job. */
async function open(page: Page, path = "/") {
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):(4002|4999)\//, (r) => r.abort("connectionrefused"));
  await page.routeWebSocket(/:(4002|4999)\//, () => {});
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.locator("main h1")).toBeVisible();
}

test.describe("top bar", () => {
  test("search finds a page and opens it", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: /^Search/ }).click();
    await page.getByPlaceholder(/Search pages/).fill("max pain");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/max-pain-pcr/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("status opens and leads to the broker page", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: /Open status details/ }).click();
    await expect(page.getByText("Last refresh")).toBeVisible();
    await page.getByRole("button", { name: "Connect your broker" }).click();
    await expect(page).toHaveURL(/\/broker-settings/);
  });

  test("refresh says when it is done, and alerts open and close", async ({ page, isMobile }) => {
    await open(page);
    if (isMobile) {
      // On phones refresh sits with the market status.
      await page.getByRole("button", { name: /Open status details/ }).click();
      await page.getByRole("button", { name: "Refresh prices" }).click();
    } else {
      await page.getByRole("button", { name: "Refresh all data" }).click();
    }
    await expect(page.getByRole("status").filter({ hasText: /^Refreshed$/ })).toHaveCount(1);
    if (isMobile) await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Open alerts" }).click();
    await expect(page.getByRole("dialog", { name: /Alerts/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the ticker only offers quotes that are on screen", async ({ page, isMobile }) => {
    test.skip(!!isMobile, "The ticker is for wide screens");
    await open(page);
    const quotes = page.getByRole("group", { name: "Market ticker" }).getByRole("link");
    await expect.poll(() => quotes.count()).toBeGreaterThanOrEqual(2);
    const box = (await page.getByRole("group", { name: "Market ticker" }).boundingBox())!;
    for (const q of await quotes.all()) {
      const b = (await q.boundingBox())!;
      expect(b.y).toBeLessThan(box.y + box.height);
    }
    await quotes.nth(1).click();
    await expect(page).toHaveURL(/\/option-chain\?symbol=BANKNIFTY/);
  });
});

test.describe("left menu", () => {
  test.skip(({ isMobile }) => !!isMobile, "Phones use the tab bar");

  test("pins a page, folds a group, switches theme and folds to icons", async ({ page }) => {
    await open(page);
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: /^Watchlist/ }).hover();
    await nav.getByRole("button", { name: "Pin Watchlist to favourites" }).click();
    await expect(nav.getByText("Favourites")).toBeVisible();
    await nav.getByRole("button", { name: "Chain & OI" }).click();
    await expect(nav.getByRole("link", { name: /^Straddles/ })).toBeHidden();
    await page.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.getByRole("radio", { name: "Light" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await page.getByRole("button", { name: "Toggle sidebar" }).click();
    await expect(page.getByRole("button", { name: "Switch to dark mode" })).toBeVisible();
  });
});

test.describe("phone menu", () => {
  test.skip(({ isMobile }) => !isMobile, "Wide screens use the left menu");
  const more = (page: Page) => page.getByRole("button", { name: "More pages" }).tap();

  test("shows every page, and a tile opens its page and closes the menu", async ({ page }) => {
    await open(page);
    await more(page);
    const menu = page.getByRole("dialog", { name: "All pages" });
    expect(await menu.getByRole("link").count()).toBeGreaterThan(25);
    // The keyboard must not come up by itself.
    await expect(menu.getByRole("searchbox")).not.toBeFocused();
    await menu.getByRole("link", { name: "Straddles" }).tap();
    await expect(page).toHaveURL(/\/straddles/);
    await expect(menu).toHaveCount(0);
  });

  test("finds a page by typing", async ({ page }) => {
    await open(page);
    await more(page);
    await page.getByRole("searchbox", { name: "Find a page" }).fill("journal");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/journal/);
  });

  test("changes the theme, arranges pages and edits the tabs", async ({ page }) => {
    await open(page);
    await more(page);
    await page.getByRole("radio", { name: "Dark" }).tap();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.getByRole("button", { name: "Arrange pages" }).tap();
    await page.getByRole("button", { name: "Hide Events" }).tap();
    await page.getByRole("button", { name: "Done" }).tap();
    const menu = page.getByRole("dialog", { name: "All pages" });
    await expect(menu.getByRole("link", { name: "Watchlist" })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Events" })).toHaveCount(0);
    await page.getByRole("button", { name: "Edit tabs" }).tap();
    await page.getByRole("checkbox", { name: "Remove Futures & rollover from the tab bar" }).tap();
    await page.getByRole("button", { name: "Save tabs" }).tap();
    await expect(page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link")).toHaveCount(3);
  });
});
