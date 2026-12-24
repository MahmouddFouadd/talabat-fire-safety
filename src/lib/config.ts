import { ISOLATED, isPreviewHost, type BuildTarget } from "./buildTarget";

// The database address is chosen when the app is built (lib/buildTarget.ts, vite.config.ts), never here.
declare const __APP_TARGET__: BuildTarget;
const target = __APP_TARGET__.env === "production" && typeof location !== "undefined" && isPreviewHost(location.hostname) ? ISOLATED : __APP_TARGET__;
export const SUPABASE_URL = target.url;
export const SUPABASE_ANON_KEY = target.key;
/** a preview with no database: the sign-in page says so */
export const IS_ISOLATED = target.env === "isolated";
export const LOGIN_DOMAIN = import.meta.env.VITE_LOGIN_DOMAIN || "fs.local";
