#!/usr/bin/env node
/**
 * Screenshot generator for docs/screenshots, driven by docs/screenshots/manifest.json.
 *
 *   npm run screenshots                         # every entry
 *   npm run screenshots -- --only dashboard     # entries whose file or title contains "dashboard"
 *   npm run screenshots -- --only iphone --only futures
 *   npm run screenshots -- --list               # print what would be captured
 *
 * Captures run against the Vite dev server in sample-data mode (no proxy, no broker keys), which is what a
 * first-time user sees. If the app already answers on SCREENSHOT_URL (default http://127.0.0.1:4001) it is reused,
 * otherwise this script starts `vite` and stops it again when done.
 *
 * Manifest entry fields: file, title, page, theme (dark|light), viewport (desktop|mobile|iphone), width, height
 * (output pixels), description. Optional: css {width,height} (browser viewport in CSS px; defaults to 1600x1000 for
 * desktop and width/2 x height/2 for phones), clip {x,y,width,height} (CSS px; output is then clip x 2),
 * scrollTo (regular expression matched against h2/h3 text; that section is scrolled to the top before capture).
 *
 * Set CHROMIUM_PATH to use a specific Chromium binary instead of Playwright's own download.
 *
 * Output is WebP. Encoder: `sharp` if installed, else python3 with Pillow, else `cwebp`. With none of them the
 * script stops instead of writing another format.
 */
import { spawn, spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(ROOT, "docs", "screenshots");
const BASE = (process.env.SCREENSHOT_URL ?? "http://127.0.0.1:4001").replace(/\/$/, "");
const SCALE = 2;
const QUALITY = 82;

const args = process.argv.slice(2);
const only = [];
for (let i = 0; i < args.length; i++) if (args[i] === "--only" && args[i + 1]) only.push(args[++i].toLowerCase());
const listOnly = args.includes("--list");

const manifest = JSON.parse(await readFile(path.join(DIR, "manifest.json"), "utf8"));
const entries = manifest.filter(
  (e) => only.length === 0 || only.some((s) => e.file.toLowerCase().includes(s) || e.title.toLowerCase().includes(s)),
);
if (entries.length === 0) {
  console.error(`No manifest entries match ${JSON.stringify(only)}.`);
  process.exit(1);
}
if (listOnly) {
  for (const e of entries) console.log(`${e.file}  ${e.page}  ${e.theme}  ${e.width}x${e.height}`);
  process.exit(0);
}

/* ---------- WebP encoder ---------- */
async function pickEncoder() {
  try {
    const sharp = (await import("sharp")).default;
    return { name: "sharp", encode: (png, w, h) => sharp(png).resize(w, h, { fit: "fill" }).webp({ quality: QUALITY }).toBuffer() };
  } catch {
    /* not installed */
  }
  if (spawnSync("python3", ["-I", "-c", "import sys\nfrom PIL import features\nsys.exit(0 if features.check('webp') else 1)"]).status === 0) {
    return {
      name: "python3 + Pillow",
      encode: (png, w, h) => {
        const code = `import sys,io\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")\nif im.size!=(${w},${h}): im=im.resize((${w},${h}),Image.LANCZOS)\nim.save(sys.stdout.buffer,"WEBP",quality=${QUALITY},method=6)`;
        const r = spawnSync("python3", ["-I", "-c", code], { input: png, maxBuffer: 256 * 1024 * 1024 });
        if (r.status !== 0) throw new Error(`Pillow failed: ${r.stderr}`);
        return r.stdout;
      },
    };
  }
  if (spawnSync("cwebp", ["-version"]).status === 0) {
    return {
      name: "cwebp",
      encode: (png, w, h) => {
        const r = spawnSync("cwebp", ["-q", String(QUALITY), "-resize", String(w), String(h), "-o", "-", "--", "-"], { input: png, maxBuffer: 256 * 1024 * 1024 });
        if (r.status !== 0) throw new Error(`cwebp failed: ${r.stderr}`);
        return r.stdout;
      },
    };
  }
  return null;
}
const encoder = await pickEncoder();
if (!encoder) {
  console.error("No WebP encoder found. Install one of: `npm i -D sharp`, python3 with Pillow (`pip install pillow`), or cwebp (libwebp-tools).");
  process.exit(1);
}

/* ---------- dev server ---------- */
async function reachable() {
  try {
    return (await fetch(BASE + "/", { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}
let server = null;
if (!(await reachable())) {
  const url = new URL(BASE);
  console.log(`Starting Vite on ${BASE} in sample-data mode ...`);
  server = spawn(process.execPath, [path.join(ROOT, "node_modules", "vite", "bin", "vite.js"), "--host", url.hostname, "--port", url.port || "4001", "--strictPort"], {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, VITE_DATA_MODE: "sample", VITE_PROXY_URL: "http://127.0.0.1:4999" },
  });
  server.stderr.on("data", (d) => process.stderr.write(d));
  const deadline = Date.now() + 120_000;
  while (!(await reachable())) {
    if (Date.now() > deadline || server.exitCode !== null) {
      server.kill();
      console.error("The Vite dev server did not start.");
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
} else {
  console.log(`Reusing the app already running on ${BASE}.`);
}
const stopServer = () => server && server.exitCode === null && server.kill();
process.on("exit", stopServer);

/* ---------- capture ---------- */
const { chromium } = await import("playwright");
const PROXY_HTTP = /^https?:\/\/(localhost|127\.0\.0\.1):(4002|4999)\//;
const PROXY_WS = /^wss?:\/\/(localhost|127\.0\.0\.1):(4002|4999)\//;
const HIDE_CSS = `
  [data-sonner-toaster], [data-sonner-toast], .Toastify, [role="status"][data-state="open"].toast { display: none !important; }
  *, *::before, *::after { caret-color: transparent !important; animation-duration: 0.001s !important; animation-delay: 0s !important; transition-duration: 0.001s !important; }
  .skeleton-shimmer { animation: none !important; }
`;

function cssViewport(e) {
  if (e.css) return e.css;
  if (e.clip) return { width: 1600, height: 1000 };
  if (e.viewport === "desktop") return { width: 1600, height: 1000 };
  return { width: Math.round(e.width / SCALE), height: Math.round(e.height / SCALE) };
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = 0;
try {
  for (const e of entries) {
    const vp = cssViewport(e);
    const phone = e.viewport !== "desktop";
    const ctx = await browser.newContext({
      viewport: vp,
      deviceScaleFactor: SCALE,
      isMobile: phone,
      hasTouch: phone,
      timezoneId: "Asia/Kolkata",
      locale: "en-IN",
      reducedMotion: "reduce",
      colorScheme: e.theme === "dark" ? "dark" : "light",
    });
    await ctx.addInitScript((theme) => {
      try {
        localStorage.setItem("theme", theme);
      } catch {
        /* storage unavailable */
      }
    }, e.theme);
    await ctx.route(PROXY_HTTP, (r) => r.abort("connectionrefused"));
    await ctx.routeWebSocket(PROXY_WS, () => {});
    const page = await ctx.newPage();
    try {
      await page.goto(BASE + e.page, { waitUntil: "domcontentloaded" });
      await page.locator("#main h1").first().waitFor({ state: "visible", timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
      await page.addStyleTag({ content: HIDE_CSS });
      await page
        .waitForFunction(() => !document.querySelector(".skeleton-shimmer, [aria-busy='true']"), null, { timeout: 20_000 })
        .catch(() => console.warn(`  ! ${e.file}: skeletons still visible after 20 s`));
      if (e.scrollTo) {
        const re = new RegExp(e.scrollTo, "i");
        const h = page.locator("#main h2, #main h3").filter({ hasText: re }).first();
        if (await h.count()) await h.evaluate((el) => el.scrollIntoView({ block: "start" }));
        else console.warn(`  ! ${e.file}: no heading matches /${e.scrollTo}/, capturing the top of the page`);
      }
      await page.waitForTimeout(900); // charts finish their entrance
      const shot = await page.screenshot({ type: "png", ...(e.clip ? { clip: e.clip } : {}) });
      const out = await encoder.encode(shot, e.width, e.height);
      await writeFile(path.join(DIR, e.file), out);
      console.log(`ok  ${e.file}  ${e.width}x${e.height}  ${(out.length / 1024).toFixed(0)} KB`);
    } catch (err) {
      failed++;
      console.error(`FAIL ${e.file}: ${err.message.split("\n")[0]}`);
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  stopServer();
}
console.log(`Encoder: ${encoder.name}. ${entries.length - failed}/${entries.length} captured.`);
process.exit(failed ? 1 : 0);
