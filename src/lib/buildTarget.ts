/* Which database a build talks to. Used by vite.config.ts at build time (the result is the only address in the bundle)
   and by config.ts in the browser. Production is chosen only on purpose:
     - Cloudflare (Workers Builds or Pages) builds the "main" branch, or
     - APP_ENV=production is set (the Android workflows that run on main or on a release tag).
   Everything else — pull-request previews, CI, a developer's machine — gets no database at all, unless
   VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY name a separate test project. The production address is refused there. */
export interface BuildTarget { env: "production" | "test" | "isolated"; url: string; key: string }

const PROD_REF = "pwijwlcqtjoaqxjnygwh";
// Public client values (all protection is Row Level Security and the RPCs). NEVER put the secret/service key here.
const PRODUCTION: BuildTarget = {
  env: "production", url: `https://${PROD_REF}.supabase.co`,
  key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB3aWp3bGNxdGpvYXF4am55Z3doIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUxNzU1NTQsImV4cCI6MjExMDc1MTU1NH0.saCq478pIMDkSJB8v4dPyp4KuNt2P75HEtKUPweyeK8",
};
/** ".invalid" can never exist (RFC 2606): a request to it fails on the device and reaches nobody */
export const ISOLATED: BuildTarget = { env: "isolated", url: "https://isolated.invalid", key: "isolated" };

export function buildTarget(env: Record<string, string | undefined>): BuildTarget {
  // stop the build instead of guessing: a guess could take the live site off its database, or put a preview on it
  const cloudflare = env.WORKERS_CI || env.CF_PAGES; const branch = env.WORKERS_CI ? env.WORKERS_CI_BRANCH : env.CF_PAGES_BRANCH;
  if (cloudflare && !branch) throw new Error("WORKERS_CI_BRANCH / CF_PAGES_BRANCH is missing: cannot tell a production build from a preview");
  const production = cloudflare ? branch === "main" : env.APP_ENV === "production";
  if (production) return PRODUCTION;
  const url = env.VITE_SUPABASE_URL?.trim(); const key = env.VITE_SUPABASE_ANON_KEY?.trim();
  if (url && key && !`${url} ${key}`.includes(PROD_REF) && key !== PRODUCTION.key) return { env: "test", url, key };
  return ISOLATED;
}

/** Cloudflare serves every uploaded version also at "<version or branch>-<worker>.<account>.workers.dev" (Pages: "<version or branch>.<project>.pages.dev"). A production build
    opened there is a preview too, so it does not connect. */
export const isPreviewHost = (host: string) => /^(.+-talabat-maintenan\.[^.]+\.workers\.dev|[^.]+\.[^.]+\.pages\.dev)$/i.test(host);
