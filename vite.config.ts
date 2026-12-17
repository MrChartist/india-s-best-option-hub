/// <reference types="vite/client" />
import { defineConfig, loadEnv, type Plugin, type PluginOption } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { ROUTES, staticPaths } from "./src/lib/routes";
import {
  SITE_NAME,
  SITE_SHORT_NAME,
  SITE_DESCRIPTION,
  canonicalHome,
  ogImageUrl,
  buildRobotsTxt,
  buildSitemapXml,
  jsonLdScriptBody,
  normaliseSiteUrl,
  softwareApplicationJsonLd,
} from "./src/lib/marketData/seo";

// ── Vendor chunking ─────────────────────────────────────────────────────────
//
// Function form so transitive dependencies land with their parent library. The app shell
// (DashboardLayout) must not depend on vendor-charts or vendor-lwc: those load with the pages that
// draw charts, so dist/index.html only preloads vendor-react and vendor-ui.

const CHUNK_GROUPS: ReadonlyArray<[chunk: string, packages: readonly string[]]> = [
  ["vendor-charts", ["recharts", "victory-vendor", "react-smooth", "recharts-scale", "decimal.js-light", "internmap"]],
  ["vendor-lwc", ["lightweight-charts", "fancy-canvas"]],
  ["vendor-react", ["react", "react-dom", "react-router", "react-router-dom", "scheduler", "clsx", "tailwind-merge"]],
];

/** "…/node_modules/@scope/pkg/dist/x.js" → "@scope/pkg"; null outside node_modules. */
export function packageNameOf(id: string): string | null {
  const norm = id.replace(/\\/g, "/");
  const i = norm.lastIndexOf("/node_modules/");
  if (i < 0) return null;
  const parts = norm.slice(i + "/node_modules/".length).split("/");
  if (!parts[0]) return null;
  return parts[0].startsWith("@") ? `${parts[0]}/${parts[1] ?? ""}` : parts[0];
}

export function vendorChunk(id: string): string | undefined {
  const pkg = packageNameOf(id);
  if (!pkg) return undefined;
  if (pkg.startsWith("d3-")) return "vendor-charts";
  if (pkg.startsWith("@tanstack/")) return "vendor-react";
  if (pkg.startsWith("@radix-ui/")) return "vendor-ui";
  for (const [chunk, pkgs] of CHUNK_GROUPS) if (pkgs.includes(pkg)) return chunk;
  return undefined;
}

/** Minimal slice of Rollup's ManualChunkMeta that the shared-chunk rule needs. */
type ChunkMeta = { getModuleInfo: (id: string) => { importedIds: readonly string[]; code: string | null } | null };

const ENTRY_MODULE = path.resolve(__dirname, "src/main.tsx").replace(/\\/g, "/");
let entryGraph: Set<string> | null = null;

/** Every module the entry (src/main.tsx) reaches through static imports: the app shell. */
function shellModules(meta: ChunkMeta): Set<string> {
  if (entryGraph) return entryGraph;
  const seen = new Set<string>();
  const stack = [ENTRY_MODULE];
  while (stack.length) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of meta.getModuleInfo(id)?.importedIds ?? []) stack.push(next.replace(/\\/g, "/"));
  }
  // Only cache a real graph (the entry may not be parsed yet on the very first call).
  if (seen.size > 1) entryGraph = seen;
  return seen;
}

let shellIcons: Set<string> | null = null;

/**
 * File names ("search.js") of the lucide icons the shell's own source imports. The lucide barrel is
 * in the shell graph and re-exports every icon, so the graph alone cannot tell which ones the shell
 * uses: read the named imports instead and resolve aliases (Loader2 → loader-circle.js) through the
 * barrel's export list. A miss only costs speed (that icon lands in ui-icons, which the shell then also loads).
 */
function shellIconFiles(meta: ChunkMeta): Set<string> {
  if (shellIcons) return shellIcons;
  const graph = shellModules(meta);
  const names = new Set<string>();
  let barrel = "";
  for (const id of graph) {
    if (packageNameOf(id) === "lucide-react") {
      if (/\/lucide-react\.js$/.test(id)) barrel = meta.getModuleInfo(id)?.code ?? "";
      continue;
    }
    if (packageNameOf(id) !== null) continue;
    const code = meta.getModuleInfo(id)?.code ?? "";
    for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']lucide-react["']/g)) {
      for (const part of m[1].split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0];
        if (name) names.add(name);
      }
    }
  }
  const files = new Set<string>();
  for (const m of barrel.matchAll(/export\s*\{([^}]*)\}\s*from\s*["']\.\/icons\/([^"']+)["']/g)) {
    const exported = m[1].split(",").map((p) => p.trim().split(/\s+as\s+/)[1]);
    if (exported.some((n) => n && names.has(n))) files.add(m[2]);
  }
  if (graph.size > 1) shellIcons = files;
  return files;
}

/**
 * Lucide icons are a few hundred bytes each, and route splitting used to give almost every icon a
 * pages share its own chunk: ~100 requests under 2 KB, each a round trip on a phone. Icons the
 * pages use go into one shared "ui-icons" chunk instead. The shell's own icons and lucide's runtime
 * go into vendor-ui (already on the first-paint path), so the entry never waits for ui-icons, and
 * no unassigned shell module gets pulled into ui-icons as one of its dependencies.
 */
export function iconChunk(id: string, meta: ChunkMeta): string | undefined {
  const norm = id.replace(/\\/g, "/");
  if (packageNameOf(norm) !== "lucide-react") return undefined;
  if (!norm.includes("/icons/")) return "vendor-ui";
  return shellIconFiles(meta).has(norm.slice(norm.lastIndexOf("/") + 1)) ? "vendor-ui" : "ui-icons";
}

let shellPkgs: Set<string> | null = null;

/** npm packages the shell reaches through static imports. */
function shellPackages(meta: ChunkMeta): Set<string> {
  if (shellPkgs) return shellPkgs;
  const graph = shellModules(meta);
  const pkgs = new Set<string>();
  for (const id of graph) {
    const pkg = packageNameOf(id);
    if (pkg) pkgs.add(pkg);
  }
  if (graph.size > 1) shellPkgs = pkgs;
  return pkgs;
}

/**
 * vendor-react and vendor-ui are modulepreloaded by index.html, so everything in them is on the
 * first-paint path of every page. Packages only pages use (react-table, the Radix select / menu /
 * tabs / scroll-area… primitives) move to "-pages" twins that load with the first page needing them.
 * Any other package the shell itself uses joins vendor-ui, so a "-pages" chunk can never pull a
 * shell dependency into itself (which would make the entry wait for it).
 */
export function firstPaintSplit(id: string, chunk: string | undefined, meta: ChunkMeta): string | undefined {
  const pkg = packageNameOf(id);
  if (!pkg) return chunk;
  const inShell = shellPackages(meta).has(pkg);
  if (chunk === "vendor-react" || chunk === "vendor-ui") return inShell ? chunk : `${chunk}-pages`;
  if (chunk === undefined && inShell) return "vendor-ui";
  return chunk;
}

function manualChunks(id: string, meta: ChunkMeta): string | undefined {
  return iconChunk(id, meta) ?? firstPaintSplit(id, vendorChunk(id), meta);
}

// ── Route preload: fetch the current page's chunks in parallel with the entry ──
//
// Pages are lazy (src/lib/routes.ts), so without help the browser only learns about a page's chunk
// after the entry has downloaded, parsed and rendered: on a phone that is a full round trip (or
// several) of dead time before the page can paint. This plugin writes a tiny inline script into
// dist/index.html that matches location.pathname against ROUTES and adds <link rel="modulepreload">
// for that page's chunk and its static imports (minus what the entry already preloads). Build only.

type RouteChunk = { fileName: string; imports: string[]; facadeModuleId: string | null; isEntry: boolean };

/** "/learn/:slug" + "/learn/iv" → true. Mirrors matchPath in src/lib/routes.ts (no wildcards). */
export function routePreloadScript(base: string, table: ReadonlyArray<[pattern: string, files: string[]]>): string {
  const files = [...new Set(table.flatMap(([, f]) => f))];
  const rows = table.map(([pattern, f]) => [pattern, f.map((x) => files.indexOf(x))]);
  // ES5, no arrow functions: it runs before anything else, on every browser the app supports.
  return (
    `(function(){var B=${JSON.stringify(base)},F=${JSON.stringify(files)},R=${JSON.stringify(rows)};` +
    `var s=(location.pathname.replace(/\\/+$/,"")||"/").split("/");` +
    `for(var i=0;i<R.length;i++){var q=R[i][0].split("/");if(q.length!==s.length)continue;var ok=1;` +
    `for(var j=0;j<q.length;j++)if(q[j].charAt(0)!==":"&&q[j]!==s[j]){ok=0;break}` +
    `if(ok){for(var k=0;k<R[i][1].length;k++){var l=document.createElement("link");l.rel="modulepreload";` +
    `l.crossOrigin="";l.href=B+F[R[i][1][k]];document.head.appendChild(l)}return}}})();`
  );
}

function routePreloadPlugin(): Plugin {
  let base = "/";
  return {
    name: "option-hub-route-preload",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return;
        const chunks = new Map<string, RouteChunk>();
        for (const out of Object.values(bundle)) if (out.type === "chunk") chunks.set(out.fileName, out);
        const closure = (start: string[], acc = new Set<string>()) => {
          for (const f of start) {
            if (acc.has(f)) continue;
            acc.add(f);
            closure(chunks.get(f)?.imports ?? [], acc);
          }
          return acc;
        };
        const entry = [...chunks.values()].find((c) => c.isEntry);
        const preloaded = entry ? closure([entry.fileName]) : new Set<string>();
        const table: Array<[string, string[]]> = [];
        for (const route of ROUTES) {
          const page = [...chunks.values()].find((c) => c.facadeModuleId?.replace(/\\/g, "/").endsWith(`/src/pages/${route.page}.tsx`));
          if (!page) continue;
          const files = [...closure([page.fileName])].filter((f) => !preloaded.has(f));
          if (files.length) table.push([route.path, files]);
        }
        if (!table.length) return;
        // First in <head>: an inline script placed after a stylesheet waits for that stylesheet to
        // download, which would hold the page's fetches back by the whole CSS transfer.
        return [{ tag: "script", children: routePreloadScript(base, table), injectTo: "head-prepend" }];
      },
    },
  };
}

// ── Dev server: tolerate malformed percent-escapes ──

/**
 * Return `url` unchanged when it decodes cleanly; otherwise percent-encode every "%" in its query
 * string (the path is left alone) so downstream decodeURI calls cannot throw.
 */
export function sanitizeMalformedQuery(url: string): string {
  try {
    decodeURI(url);
    return url;
  } catch {
    const q = url.indexOf("?");
    if (q < 0) return url;
    const hash = url.indexOf("#", q);
    const query = url.slice(q + 1, hash < 0 ? undefined : hash).replace(/%/g, "%25");
    return `${url.slice(0, q)}?${query}${hash < 0 ? "" : url.slice(hash)}`;
  }
}

// ── Site metadata: canonical, JSON-LD, sitemap.xml and robots.txt from ROUTES ──

function siteMetaPlugin(siteUrl: string): Plugin {
  const site = normaliseSiteUrl(siteUrl);
  const paths = staticPaths(ROUTES);
  const robots = buildRobotsTxt(site);
  return {
    name: "mr-chartist-site-meta",
    transformIndexHtml(html) {
      // Without VITE_SITE_URL, canonical and og:url point at the project page on mrchartist.com and
      // og:image at the copy of public/og-image.png on GitHub.
      const home = canonicalHome(site);
      const tags: Array<{ tag: string; attrs?: Record<string, string>; children?: string; injectTo: "head" }> = [
        {
          tag: "script",
          attrs: { type: "application/ld+json" },
          children: jsonLdScriptBody(softwareApplicationJsonLd(site)),
          injectTo: "head",
        },
        { tag: "link", attrs: { rel: "canonical", href: home }, injectTo: "head" },
        { tag: "meta", attrs: { property: "og:url", content: home }, injectTo: "head" },
      ];
      return { html: html.replace(/__OG_IMAGE__/g, ogImageUrl(site)), tags };
    },
    configureServer(server) {
      // A shared link with a malformed percent-escape (e.g. /watchlist?x=%E0%A4) makes Vite's dev
      // middlewares throw "URI malformed" (a 500 page plus an HMR error on every open tab). Escape the
      // stray "%" signs of a malformed query so the SPA fallback serves index.html as production does.
      server.middlewares.use((req, _res, next) => {
        if (req.url) req.url = sanitizeMalformedQuery(req.url);
        next();
      });
      // Serve the generated files in dev too, so links and crawler checks behave the same.
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        if (url === "/robots.txt") {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(robots);
          return;
        }
        if (url === "/sitemap.xml" && site) {
          res.setHeader("Content-Type", "application/xml; charset=utf-8");
          res.end(buildSitemapXml(site, paths));
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "robots.txt", source: robots });
      if (site) {
        const lastmod = new Date().toISOString().slice(0, 10);
        this.emitFile({ type: "asset", fileName: "sitemap.xml", source: buildSitemapXml(site, paths, lastmod) });
      } else {
        this.warn("VITE_SITE_URL is not set: sitemap.xml was skipped; canonical and og:url point at the mrchartist.com project page.");
      }
    },
  };
}

// ── PWA (optional until vite-plugin-pwa is installed) ─────────────────────────

const PWA_MODULE = "vite-plugin-pwa";

type VitePWAFactory = (options: Record<string, unknown>) => PluginOption;

async function loadVitePWA(): Promise<VitePWAFactory | null> {
  try {
    const mod = (await import(/* @vite-ignore */ PWA_MODULE)) as { VitePWA?: VitePWAFactory };
    return typeof mod.VitePWA === "function" ? mod.VitePWA : null;
  } catch {
    return null;
  }
}

const ONE_YEAR_S = 60 * 60 * 24 * 365;

function pwaOptions(): Record<string, unknown> {
  return {
    // Registered by src/main.tsx (src/lib/marketData/serviceWorker.ts) with an "Update available" toast.
    registerType: "prompt",
    injectRegister: false,
    includeAssets: ["favicon.svg", "favicon.ico", "apple-touch-icon.png"],
    manifest: {
      name: SITE_NAME,
      short_name: SITE_SHORT_NAME,
      id: "/",
      description: SITE_DESCRIPTION,
      lang: "en-IN",
      dir: "ltr",
      start_url: "/",
      scope: "/",
      display: "standalone",
      orientation: "any",
      // Matches the app's light background; index.html sets light and dark theme-color separately.
      theme_color: "#F3F4EE",
      background_color: "#F3F4EE",
      categories: ["finance", "education", "productivity"],
      icons: [
        { src: "/favicon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/pwa-maskable-192x192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
        { src: "/pwa-maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    workbox: {
      // App shell only: hashed JS/CSS, the HTML entry, icons and fonts. Market data is never precached.
      globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
      // The social preview image is for crawlers, not the offline app shell.
      globIgnores: ["**/og-image.png"],
      maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      navigateFallback: "/index.html",
      navigateFallbackDenylist: [/^\/api\//, /^\/health/, /^\/ws/, /^\/sitemap\.xml$/, /^\/robots\.txt$/],
      cleanupOutdatedCaches: true,
      runtimeCaching: [
        {
          // Proxy routes on any origin (the proxy usually runs on another port): never serve a cached
          // quote as live. Offline, the request fails and the UI falls back to labelled sample data.
          urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith("/api/") || url.pathname === "/health",
          handler: "NetworkOnly",
        },
        {
          urlPattern: ({ url }: { url: URL }) => url.origin === "https://fonts.googleapis.com",
          handler: "StaleWhileRevalidate",
          options: { cacheName: "google-fonts-stylesheets", expiration: { maxEntries: 10, maxAgeSeconds: ONE_YEAR_S } },
        },
        {
          urlPattern: ({ url }: { url: URL }) => url.origin === "https://fonts.gstatic.com",
          handler: "StaleWhileRevalidate",
          options: {
            cacheName: "google-fonts-webfonts",
            expiration: { maxEntries: 30, maxAgeSeconds: ONE_YEAR_S },
            cacheableResponse: { statuses: [0, 200] },
          },
        },
      ],
    },
    devOptions: { enabled: false },
  };
}

// https://vitejs.dev/config/
export default defineConfig(async ({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  // No service worker in tests or in the desktop / iOS app build (mode "desktop"): the app bundle
  // already ships every asset offline, and a stray worker would cache across app updates.
  const VitePWA = mode === "test" || mode === "desktop" ? null : await loadVitePWA();
  const plugins: PluginOption[] = [react(), siteMetaPlugin(env.VITE_SITE_URL ?? ""), routePreloadPlugin()];
  if (VitePWA) plugins.push(VitePWA(pwaOptions()));

  return {
    server: {
      host: "0.0.0.0",
      port: 4001,
      hmr: {
        overlay: false,
      },
    },
    plugins,
    define: {
      // Lets src/main.tsx skip service-worker registration when the PWA plugin is not installed.
      "import.meta.env.VITE_PWA_ENABLED": JSON.stringify(VitePWA ? "true" : "false"),
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
      dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
    },
    build: {
      sourcemap: false,
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks,
        },
      },
    },
  };
});
