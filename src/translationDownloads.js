// @ts-check

/** The host of Mozilla's translation engine and models */
export const TRANSLATION_ATTACHMENTS_HOST = 'firefox-settings-attachments.cdn.mozilla.net'

// Mozilla's server refuses to send them to Chromium's user agent, which
// Electron and Android's WebView use, and sends them to Firefox's.
export const TRANSLATION_DOWNLOAD_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'
