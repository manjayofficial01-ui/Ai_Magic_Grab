const { contextBridge } = require("electron");

const arg = process.argv.find((a) => a.startsWith("--api-base-url="));
const apiBaseUrl = arg ? arg.slice("--api-base-url=".length) : "http://127.0.0.1:8000";

contextBridge.exposeInMainWorld("layercraftConfig", {
  apiBaseUrl,
  isElectron: true,
  // Electron always starts its own loopback backend, so AI-capable uploads go
  // through it; the browser-only fallback is for the hosted static export.
  useBackend: true,
});
