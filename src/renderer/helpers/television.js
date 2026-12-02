/**
 * Whether the app runs on Android TV or Google TV, which AndroidUiPlugin.java
 * reports before the page's scripts run, so that settings can start with
 * defaults for TVs.
 */
export const startsOnTelevision = Boolean(process.env.IS_CAPACITOR && !process.env.IS_IOS && globalThis.opentubexTelevision === true)
