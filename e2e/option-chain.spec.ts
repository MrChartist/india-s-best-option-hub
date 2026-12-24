import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):(4002|4999)\//, (route) => route.abort("connectionrefused"));
});

test("the price panel fits its box, and its numbers can be put away", async ({ page, isMobile }) => {
  await page.goto("/option-chain", { waitUntil: "domcontentloaded" });
  const hero = page.getByRole("region", { name: "Chain summary" });
  await expect(hero.getByRole("img", { name: /^Spot .*max pain/ })).toBeVisible();
  // Nothing inside is cut off by the panel's rounded edge.
  expect(await hero.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  if (isMobile) {
    // Phones start with the price and levels; the ratios are one tap away.
    await expect(hero.getByText("Max pain", { exact: true })).toHaveCount(0);
    await hero.getByRole("button", { name: "More numbers" }).click();
    await expect(hero.getByText("Max pain", { exact: true }).first()).toBeVisible();
    await hero.getByRole("button", { name: "Less" }).click();
    await expect(hero.getByText("Max pain", { exact: true })).toHaveCount(0);
    return;
  }
  await hero.getByRole("button", { name: "Hide stats" }).click();
  await expect(hero.getByRole("img")).toHaveCount(0);
  await expect(hero.getByRole("button", { name: "Show stats" })).toBeVisible();
});

test("on a phone, tapping a strike opens big trade buttons that fill the basket", async ({ page }, info) => {
  test.skip(!/mobile/i.test(info.project.name), "phones only");
  await page.goto("/option-chain", { waitUntil: "domcontentloaded" });
  const strike = page.locator('tr[data-atm="true"]').getByRole("button", { name: /^Trade / });
  await strike.click();
  const dock = page.getByRole("region", { name: /^Trade / });
  await expect(dock).toBeVisible();
  for (const b of await dock.getByRole("button").all()) {
    const box = await b.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(43);
  }
  // The dock clears the tab bar.
  const nav = await page.getByRole("navigation", { name: "Quick navigation" }).boundingBox();
  const d = await dock.boundingBox();
  expect((d?.y ?? 0) + (d?.height ?? 0)).toBeLessThanOrEqual(nav?.y ?? 0);
  await dock.getByRole("button", { name: /^Buy .* CE/ }).click();
  await expect(page.getByRole("button", { name: /1\s*legs, open basket/ })).toBeVisible();
  await dock.getByRole("button", { name: "Close" }).click();
  await expect(dock).toHaveCount(0);
});
