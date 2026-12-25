/* global chrome */
// Runs on TrackMe pages only. It passes messages between the page and the background worker and
// holds nothing. The worker checks which site a message came from.
(() => {
  // Injected again after an update: the old copy has lost its extension and must not block this one.
  if (globalThis.trackmeBridgeAlive && globalThis.trackmeBridgeAlive()) return;
  globalThis.trackmeBridgeAlive = () => Boolean(chrome.runtime && chrome.runtime.id);

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.source !== "trackme-page") return;
    try {
      chrome.runtime.sendMessage({ type: "WEB_LINK", message: data.message }, (reply) => {
        if (chrome.runtime.lastError || !reply) return;
        window.postMessage({ source: "trackme-extension", id: data.id, reply }, location.origin);
      });
    } catch {
      // The extension was removed or reloaded: this copy is finished.
    }
  });
  window.postMessage({ source: "trackme-extension", ready: true }, location.origin);
})();
