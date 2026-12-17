/**
 * Whether the app runs on a TV or TV box (see Television.java), which AndroidUiPlugin.java
 * reports before the page's scripts run, so that settings can start with
 * defaults for TVs.
 */
export const startsOnTelevision = Boolean(process.env.IS_ANDROID && globalThis.opentubexTelevision === true)
