// Registers the browser build's service worker. index.ejs passes the build's
// version, so each build's worker replaces the previous build's cache.
if ('serviceWorker' in navigator) {
  // Browsers refuse workers on pages whose certificate they only accepted after
  // a warning, such as a self-hosted server's self-signed one. The app works
  // without the worker's offline cache, so only log why it failed.
  navigator.serviceWorker.register(`pwabuilder-sw.js?v=${document.currentScript.dataset.version}`, { scope: './' })
    .catch(error => console.warn('Service worker registration failed:', error))
}
