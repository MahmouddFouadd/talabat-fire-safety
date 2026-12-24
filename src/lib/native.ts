import { App as CapApp } from "@capacitor/app";
import { StatusBar, Style } from "@capacitor/status-bar";
import { SplashScreen } from "@capacitor/splash-screen";
import { supabase } from "./supabase";
import { isHomeHash } from "./screens";

/** Android shell behaviour: status bar, splash, hardware back button. */
/** the status bar follows the app's look: white with dark icons, or the dark theme's background with light icons */
async function paintStatusBar() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  try { await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }); await StatusBar.setBackgroundColor({ color: dark ? "#0B1220" : "#FFFFFF" }); } catch { /* not supported */ }
}

export async function initNative() {
  await paintStatusBar();
  window.addEventListener("fs-theme", () => { void paintStatusBar(); });
  SplashScreen.hide().catch(() => undefined);
  // The Android WebView can be frozen in the background, so the token timer misses its slot.
  // Renew the session as soon as the app is back in front instead of on the next failed request.
  CapApp.addListener("appStateChange", ({ isActive }) => {
    if (isActive) supabase.auth.startAutoRefresh().catch(() => undefined);
    else supabase.auth.stopAutoRefresh().catch(() => undefined);
  });
  CapApp.addListener("backButton", ({ canGoBack }) => {
    const overlay = document.querySelector(".overlay");
    if (overlay) { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return; }
    if (canGoBack && !isHomeHash(location.hash)) history.back();
    else CapApp.minimizeApp();
  });
}
