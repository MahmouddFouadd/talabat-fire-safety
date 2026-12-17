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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plain = (status, text) => new Response(text, {
  status,
  headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

/** Where /u/<id> goes: "<APP_URL or this origin>/#/asset/<id>"; null when the path is not exactly /u/<uuid>. */
export function resolveUnit(url, appUrl) {
  const m = /^\/u\/([^/]+)\/?$/.exec(url.pathname);
  if (!m || !UUID.test(m[1])) return null;
  let base = url.origin;
  if (appUrl) {
    try {
      const a = new URL(appUrl);
      if (a.protocol === "https:" || a.hostname === "localhost") base = a.origin + a.pathname.replace(/\/+$/, "");
    } catch { /* invalid APP_URL: stay on this origin */ }
  }
  return `${base}/#/asset/${m[1].toLowerCase()}`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/u" || url.pathname.startsWith("/u/")) {
      const to = resolveUnit(url, env.APP_URL);
      if (!to) return plain(404, "Not found");
      return new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
    const res = await env.ASSETS.fetch(request);
    const type = res.headers.get("Content-Type") || "";
    if (url.pathname.startsWith("/assets/") && type.startsWith("text/html")) return plain(404, "Not found");
    return res;
  },
};
