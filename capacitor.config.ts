import type { CapacitorConfig } from "@capacitor/cli";

// P3 (APK). After `npm run build`, run `npx cap add android` once, then
// `npm run cap:sync` + `npm run cap:open` to build a debug APK in Android Studio.
const config: CapacitorConfig = {
  appId: "com.markreview.app",
  appName: "마크리뷰",
  webDir: "dist",
  android: {
    // IndexedDB must survive the WebView lifecycle (T-18).
    allowMixedContent: false,
  },
};

export default config;
