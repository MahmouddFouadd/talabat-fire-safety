// Edge entry for the static site (Cloudflare Workers static assets).
// Runs only for /assets/* and /u/* (see run_worker_first in wrangler.jsonc). Everything else is served
// straight from the asset store with the SPA fallback, exactly as before.
//
// /assets/*: with not_found_handling = "single-page-application", a request for a file that does not
// exist (e.g. an old hashed chunk after a new deploy) gets index.html with status 200. The browser
// then refuses it as a module ("MIME type text/html") and lazy pages such as the inspection /
// offline queue fail to load. A missing asset must be a real 404 so the app can recover (reload).
//
// /u/<unit id>: the permanent address printed in every equipment QR label. It reads no data and needs no
// sign-in: it only redirects to the app's unit page, where sign-in and permissions apply. The app's address is
// the APP_URL variable (Cloudflare → Worker → Settings → Variables; kept across deploys by keep_vars), or this
// same address when APP_URL is empty — so the app can move to another domain later without reprinting labels.
//
// /u/assets/index-*.js: the rescue of devices that opened the app before version 1.28.0. Their saved service worker answers
// /u/<unit id> itself with the app's index.html, whose relative script address becomes /u/assets/index-….js — a file
// that never existed, so the person saw a blank page. That one request does reach this Worker: the answer is a small
// script that opens the unit page. No update or reinstall is needed on the device.
const OLD_ENTRY = /^\/u\/(?:[^/]+\/)?assets\/index-[\w-]+\.js$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plain = (status, text) => new Response(text, {
  status,
  headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** /u/ address that is not a unit: still a 404, with a page the person can read and a way into the app. */
const notFoundPage = (base) => new Response(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>الكود ده مش صحيح · Invalid QR code</title>
<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;box-sizing:border-box;text-align:center;line-height:1.6}main{max-width:420px}h1{font-size:22px;margin:0 0 8px}a{display:inline-block;margin:18px 0;padding:12px 22px;border-radius:12px;background:#c2410c;color:#fff;text-decoration:none;font-weight:700}</style></head>
<body><main><h1>الكود ده مش صحيح</h1><p>الرابط مش بتاع معدة مسجّلة. امسح الكود تاني، أو افتح التطبيق ودوّر على المعدة.</p>
<div lang="en" dir="ltr"><h1>This code is not valid</h1><p>The link does not belong to a registered unit. Scan the code again, or open the app and search for the unit.</p></div>
<a href="${esc(`${base}/`)}">افتح التطبيق · Open the app</a></main></body></html>
`, {
  status: 404,
  headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" },
});

/** The app's address without a trailing slash: APP_URL when it is a safe address, else this origin. */
function appBase(url, appUrl) {
  if (appUrl) {
    try {
      const a = new URL(appUrl);
      if (a.protocol === "https:" || a.hostname === "localhost") return a.origin + a.pathname.replace(/\/+$/, "");
    } catch { /* invalid APP_URL: stay on this origin */ }
  }
  return url.origin;
}

/** Where /u/<id> goes: "<APP_URL or this origin>/#/asset/<id>"; null when the path is not exactly /u/<uuid>. */
export function resolveUnit(url, appUrl) {
  const m = /^\/u\/([^/]+)\/?$/.exec(url.pathname);
  if (!m || !UUID.test(m[1])) return null;
  return `${appBase(url, appUrl)}/#/asset/${m[1].toLowerCase()}`;
}

/** The rescue script: reads the unit id from the page's own address and opens the unit page (anything else: the app's home). */
export const rescueScript = (base) =>
  `const m=/^\\/u\\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\\/?$/i.exec(location.pathname);location.replace(${JSON.stringify(`${base}/`)}+(m?"#/asset/"+m[1].toLowerCase():""));`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/u" || url.pathname.startsWith("/u/")) {
      if (OLD_ENTRY.test(url.pathname)) return new Response(rescueScript(appBase(url, env.APP_URL)), {
        headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
      const to = resolveUnit(url, env.APP_URL);
      if (!to) return notFoundPage(appBase(url, env.APP_URL));
      return new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
    const res = await env.ASSETS.fetch(request);
    const type = res.headers.get("Content-Type") || "";
    if (url.pathname.startsWith("/assets/") && type.startsWith("text/html")) return plain(404, "Not found");
    return res;
  },
};
