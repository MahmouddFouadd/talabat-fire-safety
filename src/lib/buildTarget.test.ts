import { describe, expect, it } from "vitest";
import { buildTarget, isPreviewHost } from "./buildTarget";

describe("which database a build uses", () => {
  const prod = buildTarget({ APP_ENV: "production" });
  it("production only on purpose: Cloudflare's main branch or APP_ENV=production", () => {
    expect(prod.env).toBe("production");
    expect(buildTarget({ WORKERS_CI: "1", WORKERS_CI_BRANCH: "main" })).toEqual(prod);
    expect(buildTarget({ CF_PAGES: "1", CF_PAGES_BRANCH: "main" })).toEqual(prod);
  });
  it("previews, CI and developer machines get no database", () => {
    for (const env of [{}, { CI: "true", GITHUB_REF: "refs/heads/main" }, { WORKERS_CI: "1", WORKERS_CI_BRANCH: "claude/x" }, { WORKERS_CI: "1", WORKERS_CI_BRANCH: "main-2" },
      { WORKERS_CI: "1", WORKERS_CI_BRANCH: "claude/x", APP_ENV: "production" }, { APP_ENV: "Production" }, { CF_PAGES: "1", CF_PAGES_BRANCH: "claude/x", APP_ENV: "production" }]) {
      const t = buildTarget(env);
      expect(t).toMatchObject({ env: "isolated", url: "https://isolated.invalid" }); expect(JSON.stringify(t)).not.toContain("supabase.co");
    }
  });
  it("a test project is used outside production; the production project is refused there", () => {
    expect(buildTarget({ VITE_SUPABASE_URL: "https://test.supabase.co", VITE_SUPABASE_ANON_KEY: "k" })).toEqual({ env: "test", url: "https://test.supabase.co", key: "k" });
    expect(buildTarget({ VITE_SUPABASE_URL: prod.url, VITE_SUPABASE_ANON_KEY: "k" }).env).toBe("isolated");
    expect(buildTarget({ VITE_SUPABASE_URL: "https://proxy.example.com", VITE_SUPABASE_ANON_KEY: prod.key }).env).toBe("isolated");
    expect(buildTarget({ VITE_SUPABASE_URL: "https://test.supabase.co" }).env).toBe("isolated");
    expect(buildTarget({ WORKERS_CI: "1", WORKERS_CI_BRANCH: "main", VITE_SUPABASE_URL: "https://test.supabase.co", VITE_SUPABASE_ANON_KEY: "k" })).toEqual(prod);
  });
  it("an unknown Cloudflare branch stops the build", () => { expect(() => buildTarget({ WORKERS_CI: "1" })).toThrow(/WORKERS_CI_BRANCH/); expect(() => buildTarget({ CF_PAGES: "1" })).toThrow(/CF_PAGES_BRANCH/); });
  it("version and branch addresses are previews; the live address, the phone app and other domains are not", () => {
    for (const h of ["a4f4c397-talabat-maintenan.mafsm1133.workers.dev", "claude-x-talabat-maintenan.mafsm1133.workers.dev", "a4f4c397.talabat-fire-safety.pages.dev"]) expect(isPreviewHost(h)).toBe(true);
    for (const h of ["talabat-maintenan.mafsm1133.workers.dev", "localhost", "talabat-fire-safety.pages.dev", "facilities.example.com"]) expect(isPreviewHost(h)).toBe(false);
  });
});
