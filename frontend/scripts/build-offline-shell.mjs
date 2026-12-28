// Builds dist/offline-app.html: the whole app as ONE self-contained file
// (scripts, styles and fonts inlined), for the Android app to open when
// the live site can't be reached (see HANDOVER "App round: offline").
//
// Why one file: Capacitor serves its "error page" (capacitor.config.json
// server.errorPath) from inside the APK, but only that exact path; any
// /assets/*.js it referenced would go to the network and fail offline.
// With server.hostname set to the live site's host, this page runs on the
// same origin as the live site, so it shares the login cookie and the
// saved data (offline.js, IndexedDB), and goes back to the live site as
// soon as the connection returns (src/main.jsx).
//
// Runs after `vite build` (package.json "build"). It's a second build of
// the same source with everything inlined; the normal dist/ is untouched
// apart from this one extra file.
import { build } from "vite";
import { readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "dist-offline");

process.env.FD_ONE_FILE = "1"; // vite.config.js: no separate library file
await build({
  root,
  logLevel: "warn",
  build: {
    outDir,
    emptyOutDir: true,
    // Inline every asset (fonts, images) as data: URLs.
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    copyPublicDir: false,
    chunkSizeWarningLimit: 100000,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

let html = await readFile(path.join(outDir, "index.html"), "utf8");
const escapeScript = (code) => code.replace(/<\/script/gi, "<\\/script");

// The module script(s) Vite emitted.
const scripts = [...html.matchAll(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g)];
if (scripts.length !== 1) throw new Error(`expected one module script, found ${scripts.length}`);
for (const [tag, src] of scripts) {
  const code = await readFile(path.join(outDir, src.replace(/^\//, "")), "utf8");
  html = html.replace(tag, () => `<script type="module">${escapeScript(code)}</script>`);
}
for (const [tag, href] of [...html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)]) {
  const css = await readFile(path.join(outDir, href.replace(/^\//, "")), "utf8");
  html = html.replace(tag, () => `<style>${css}</style>`);
}
// The theme boot script, inlined too, and the flag the app reads to know
// it's the offline copy. No manifest: this page is never installed.
const boot = await readFile(path.join(root, "public", "boot-theme.js"), "utf8");
html = html.replace('<script src="/boot-theme.js"></script>', () => `<script>${escapeScript(boot)}</script>`);
html = html.replace(/<link rel="manifest"[^>]*>\n?/, "");
html = html.replace("<head>", '<head>\n    <script>window.__FD_OFFLINE_SHELL__ = true;</script>');

if (/src="\/assets\/|href="\/assets\//.test(html)) throw new Error("offline shell still references /assets/ files");
await writeFile(path.join(root, "dist", "offline-app.html"), html);
await rm(outDir, { recursive: true, force: true });
console.log(`offline-app.html: ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
