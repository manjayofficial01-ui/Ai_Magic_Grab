// Runtime backend URL for the static web build.
// Electron's preload.js sets window.layercraftConfig first, so leave it untouched.
(function () {
  if (window.layercraftConfig) return;
  var params = new URLSearchParams(window.location.search);
  var override = params.get("api");
  var saved = null;
  try { saved = window.localStorage.getItem("amg.apiBaseUrl"); } catch {}
  var apiBaseUrl = override || saved || "http://127.0.0.1:8000";
  // A public HTTPS page (GitHub Pages) cannot call a plain-HTTP loopback
  // backend: Chromium's Private Network Access blocks it. Only talk to a
  // backend when one is explicitly configured, or when the page itself is
  // served locally (dev server / local static export beside the backend).
  var localPage = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(window.location.hostname);
  window.layercraftConfig = {
    apiBaseUrl: apiBaseUrl,
    isElectron: false,
    backendConfigured: !!(override || saved),
    useBackend: !!(override || saved) || localPage,
  };
})();
