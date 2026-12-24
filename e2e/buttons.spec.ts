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

for (const path of staticPaths()) {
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
