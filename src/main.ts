import "highlight.js/styles/github-dark.css";
import "./styles.css";
import { App } from "./ui/app.ts";
import { store } from "./store/store.ts";

const root = document.getElementById("app");
if (!root) throw new Error("#app not found");

const app = new App(root);
void app.start();

// Persist before the app is backgrounded or closed — survives reload and the
// Android WebView lifecycle (T-6 / T-18).
window.addEventListener("pagehide", () => void store.flush());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void store.flush();
});
