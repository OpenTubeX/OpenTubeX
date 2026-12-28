/**
 * Whether the app runs on a TV or TV box, so that settings can start with
 * defaults for TVs. On Android, AndroidUiPlugin.java reports it before the
 * page's scripts run (see Television.java).
 */
export const startsOnTelevision = Boolean(process.env.IS_WEBOS || (process.env.IS_ANDROID && globalThis.opentubexTelevision === true))
