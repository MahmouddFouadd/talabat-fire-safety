/** Build identity injected by vite.config.ts (also served as /version.json). */
declare const __APP_BUILD__: { version: string; commit: string; built_at: string } | undefined;
export const BUILD = typeof __APP_BUILD__ !== "undefined" ? __APP_BUILD__ : { version: "dev", commit: "unknown", built_at: "" };
export const buildLabel = () => `v${BUILD.version} · ${BUILD.commit.slice(0, 7)}`;
