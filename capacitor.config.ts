import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.talabatmart.firesafety",
  appName: "Talabat Mart Facilities",
  webDir: "dist",
  android: { allowMixedContent: false },
  plugins: {
    SplashScreen: { launchShowDuration: 900, backgroundColor: "#12302B", showSpinner: false },
    StatusBar: { style: "LIGHT", backgroundColor: "#FFFFFF" }
  }
};
export default config;
