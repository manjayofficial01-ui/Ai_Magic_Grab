// Runtime backend URL for the static web build.
// Electron's preload.js sets window.layercraftConfig first, so leave it untouched.
(function () {
  if (window.layercraftConfig) return;
  var params = new URLSearchParams(window.location.search);
  var override = params.get("api");
  var saved = null;
  try { saved = window.localStorage.getItem("amg.apiBaseUrl"); } catch {}
  var apiBaseUrl = override || saved || "http://127.0.0.1:8000";
  window.layercraftConfig = { apiBaseUrl: apiBaseUrl, isElectron: false };
})();
