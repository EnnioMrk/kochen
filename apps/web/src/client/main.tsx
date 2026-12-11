import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// Loads the install-prompt listener before the browser fires the event.
import "./lib/install";
import { preloadMainRoutes } from "./lib/preload";
import { serviceWorkerUrl } from "./lib/sw";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("root missing");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Warm the main route chunks after the first paint. They are small and the
// browser fetches them in parallel, so the next navigation is instant.
const idle = (
  window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  }
).requestIdleCallback;
if (idle) idle(() => preloadMainRoutes(), { timeout: 4000 });
else window.setTimeout(preloadMainRoutes, 2000);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(serviceWorkerUrl());
  });
}
