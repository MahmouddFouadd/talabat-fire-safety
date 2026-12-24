import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildTarget } from "./src/lib/buildTarget";

// Build identity: lets anyone check which commit is live (GET /version.json) and shows it in the app.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const commit = (() => {
  const env = process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA;
  if (env) return env;
  try { return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return "unknown"; }
})();
// Which database this build uses: production only from the main branch (see src/lib/buildTarget.ts)
const TARGET = buildTarget({ ...loadEnv("", process.cwd(), "VITE_"), ...process.env });
console.log(`database: ${TARGET.env}`);
const BUILD = { version: pkg.version, commit, built_at: new Date().toISOString(), database: TARGET.env };

/** "https://*.supabase.co" in index.html and _headers stands for the database of this build */
const cspFor = (text: string) => {
  if (!text.includes("https://*.supabase.co")) throw new Error("Content-Security-Policy: no database placeholder found");
  return text.replaceAll("wss://*.supabase.co", TARGET.url.replace(/^http/, "ws")).replaceAll("https://*.supabase.co", TARGET.url);
};

export default defineConfig({
  base: "./",
  define: { __APP_BUILD__: JSON.stringify(BUILD), __APP_TARGET__: JSON.stringify(TARGET) },
  plugins: [
    react(),
    // the browser itself refuses every other database: the page may only talk to the one this build is for
    { name: "database-csp", transformIndexHtml: { order: "pre", handler: (html: string) => cspFor(html) },
      writeBundle(o: { dir?: string }) { const f = join(o.dir ?? "dist", "_headers"); writeFileSync(f, cspFor(readFileSync(f, "utf8"))); } },
    { name: "build-version", generateBundle() { this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify(BUILD) }); } },
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icons/*.png", "brand/*.png"],
      manifest: {
        name: "Talabat Mart Facilities", short_name: "Talabat Mart Facilities", lang: "ar", dir: "rtl",
        start_url: "./", scope: "./", display: "standalone", orientation: "any",
        background_color: "#12302B", theme_color: "#FFFFFF",   // the same as index.html and the Android splash
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        navigateFallback: "index.html",
        // /u/<unit id> (printed QR labels) must reach the server, which redirects to the unit page; the saved index.html there is a blank page
        navigateFallbackDenylist: [/^\/u(\/|$)/],
        // never cache API / auth responses
        runtimeCaching: [{ urlPattern: ({ url }) => /\.supabase\.co$|\.invalid$/.test(url.hostname), handler: "NetworkOnly" }]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        // QA-002: the shared libraries in their own long-lived chunk keep every JS file under the 500 kB warning
        manualChunks(id: string) {
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|@tanstack|@supabase)[\\/]/.test(id)) return "vendor";
          return undefined;
        }
      }
    }
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] }
} as never);
