import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// Loads the install-prompt listener before the browser fires the event.
import "./lib/install";
import { serviceWorkerUrl } from "./lib/sw";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("root missing");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    // `updateViaCache: none` keeps a cached worker script from hiding a new
    // build from an open page.
    void navigator.serviceWorker.register(serviceWorkerUrl(), { updateViaCache: "none" });
  });
}
