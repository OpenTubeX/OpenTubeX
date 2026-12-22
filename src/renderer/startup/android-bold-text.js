// AndroidUiPlugin.java runs this before the page's scripts when the system's
// Bold Text setting is on, which WebView ignores, so that boot.js can make the
// page's text heavier before its first paint.
globalThis.opentubexBoldText = true
