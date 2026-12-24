import { expect, test, type Page } from "@playwright/test";
import { staticPaths } from "../src/lib/routes";

/**
 * Small-button sweep on every static page: each control has a name, nothing covers it, and on phones it can be
 * hit within a comfortable area. Also: ⓘ buttons open on tap, not only on hover.
 */
const CONTROLS = "button, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio]";
/** WCAG 2.5.8 asks for 24px. Our own target is 44px where the layout has room (touch-target.ts). */
const MIN_HIT = 24;

async function offline(page: Page) {
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):(4002|4999)\//, (r) => r.abort("connectionrefused"));
  await page.routeWebSocket(/:(4002|4999)\//, () => {});
}

const TABS = ["quadrant", "ban", "rollover", "bigmoney"].map((t) => `/screener?tab=${t}`);

for (const path of [...staticPaths(), ...TABS]) {
  test(`small buttons are usable on ${path}`, async ({ page, isMobile }) => {
    await offline(page);
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await page.locator("main").waitFor();
    await page.waitForTimeout(1200);
    const problems = await page.evaluate(
      ({ CONTROLS, MIN_HIT, isMobile }) => {
        const out: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(CONTROLS)) {
          const s = getComputedStyle(el);
          if (el.closest("[aria-hidden=true], [inert]") || s.visibility === "hidden" || s.opacity === "0") continue;
          if (el.matches(":disabled, [aria-disabled=true]") || el.getBoundingClientRect().width < 2) continue;
          el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          const r = el.getBoundingClientRect();
          const label = el.closest("label") ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
          const name = (el.getAttribute("aria-label") ?? el.getAttribute("aria-labelledby") ?? (el.innerText || el.textContent || el.title || label?.textContent || "")).trim();
          const tag = `${el.getAttribute("role") ?? "button"} "${name.slice(0, 40)}" ${Math.round(r.width)}x${Math.round(r.height)}`;
          if (!name) out.push(`no name: ${tag} ${el.className.slice(0, 60)}`);
          const x = r.x + r.width / 2;
          const y = r.y + r.height / 2;
          const hits = (px: number, py: number) => {
            const t = document.elementFromPoint(px, py);
            return !!t && (el.contains(t) || !!label?.contains(t));
          };
          if (!hits(x, y)) {
            out.push(`covered: ${tag}`);
            continue;
          }
          if (!isMobile) continue;
          const reach = (dx: number, dy: number) => {
            let n = 0;
            while (n < 22 && hits(x + dx * n, y + dy * n)) n++;
            return n;
          };
          const w = reach(1, 0) + reach(-1, 0);
          const h = reach(0, 1) + reach(0, -1);
          if (w < MIN_HIT || h < MIN_HIT) out.push(`hard to tap (${w}x${h}): ${tag}`);
        }
        return out;
      },
      { CONTROLS, MIN_HIT, isMobile: !!isMobile },
    );
    expect(problems).toEqual([]);
  });
}

test("help buttons open when tapped or clicked", async ({ page, isMobile }) => {
  await offline(page);
  await page.goto("/paper-trading");
  const help = page.getByRole("button", { name: "About Paper account value" }).first();
  await help.scrollIntoViewIfNeeded();
  await (isMobile ? help.tap() : help.click());
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

/**
 * Pop-ups: opens everything on the page that says it opens something (aria-haspopup), and checks that it fits the
 * screen, that nothing in it is covered, unnamed or too small to tap, and that Escape closes it.
 */
const POPUP_PAGES = ["/", "/watchlist", "/option-chain", "/max-pain-pcr", "/screener", "/straddles", "/gex", "/strategy-builder", "/optimizer", "/paper-trading", "/journal", "/broker-settings?tab=brokers", "/broker-settings?tab=tools", "/ideas", "/events", "/calculators?tab=margin", "/futures", "/volatility", "/contract", "/expiry-day"];
const OVERLAY = "[role=dialog], [role=alertdialog], [role=menu], [role=listbox]";

// The one-time "Ready to work offline" message sits over the bottom of the screen for a few seconds.
test.use({ serviceWorkers: "block" });

for (const path of POPUP_PAGES) {
  test(`pop-ups fit and work on ${path}`, async ({ page, isMobile }) => {
    test.slow();
    await offline(page);
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await page.locator("main").waitFor();
    await page.waitForTimeout(1200);
    const problems: string[] = [];
    const triggers = page.locator("main :is([aria-haspopup], button[role=combobox]):not(:disabled)").filter({ visible: true });
    const total = await triggers.count();
    const seen = new Set<string>();
    for (let i = 0; i < total && seen.size < 14; i++) {
      const trigger = triggers.nth(i);
      const name = ((await trigger.getAttribute("aria-label")) ?? (await trigger.innerText())).trim().replace(/\s+/g, " ");
      const kind = name.replace(/[A-Z&]{3,}|[\d.,]+/g, "#"); // one of each kind: "Actions for NIFTY" stands for every row
      if (seen.has(kind)) continue;
      seen.add(kind);
      // Twice: a jump down the page makes sections above render, which moves the button.
      await trigger.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await trigger.scrollIntoViewIfNeeded();
      await (isMobile ? trigger.tap() : trigger.click());
      const overlay = page.locator(OVERLAY).filter({ visible: true }).last();
      await expect(overlay, `"${name}" opens`).toBeVisible();
      await page.waitForTimeout(350);
      const found = await overlay.evaluate(
        (root, { MIN_HIT, isMobile }) => {
          const out: string[] = [];
          const box = root.getBoundingClientRect();
          if (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) out.push(`off screen: ${[box.left, box.top, box.right, box.bottom].map(Math.round).join(", ")}`);
          const controls = "button, a[href], [role=switch], [role=radio], [role=tab], [role^=menuitem], [role=option], [role=combobox]";
          for (const el of [...root.querySelectorAll<HTMLElement>(controls)].slice(0, 60)) {
            const s = getComputedStyle(el);
            if (el.closest("[aria-hidden=true], [inert], details:not([open]) > :not(summary)") || s.visibility === "hidden" || s.opacity === "0") continue;
            if (el.matches(":disabled, [aria-disabled=true], [data-disabled]") || el.getBoundingClientRect().width < 2) continue;
            el.scrollIntoView({ block: "center", behavior: "instant" });
            const r = el.getBoundingClientRect();
            const label = el.closest("label") ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
            const text = (el.getAttribute("aria-label") ?? el.getAttribute("aria-labelledby") ?? (el.innerText || label?.textContent || "")).trim();
            if (!text) out.push(`no name: ${el.className.slice(0, 60)}`);
            const hits = (x: number, y: number) => {
              const t = document.elementFromPoint(x, y);
              return !!t && (el.contains(t) || !!label?.contains(t));
            };
            const x = r.x + r.width / 2;
            const y = r.y + r.height / 2;
            if (!hits(x, y)) out.push(`covered: ${text.slice(0, 40)}`);
            else if (isMobile && (!hits(x, y - MIN_HIT / 2 + 1) || !hits(x, y + MIN_HIT / 2 - 1))) out.push(`hard to tap: ${text.slice(0, 40)}`);
          }
          return out;
        },
        { MIN_HIT: 32, isMobile: !!isMobile },
      );
      problems.push(...found.map((f) => `${name}: ${f}`));
      await page.keyboard.press("Escape");
      await expect(overlay, `Escape closes "${name}"`).toBeHidden();
    }
    expect(problems).toEqual([]);
  });
}
