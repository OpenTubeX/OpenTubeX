import { watchPortalSetting } from './portalSettings'

const DEFAULT_BUTTON_LAYOUT = ':minimize,maximize,close'

/** @type {Promise<string> | null} */
let buttonLayout = null
/** @type {Set<(layout: string) => void>} */
const listeners = new Set()

/**
 * The title bar button layout in GTK's format, such as `close,minimize,maximize:`.
 * The XDG settings portal provides it on GNOME and translates KWin's button
 * settings on Plasma. Without an answer from the portal, it is the default,
 * so desktops without a portal never wait for D-Bus again.
 * @returns {Promise<string>}
 */
export function getWindowButtonLayout() {
  buttonLayout ??= new Promise(resolve => {
    watchPortalSetting('org.gnome.desktop.wm.preferences', 'button-layout', value => {
      const layout = typeof value === 'string' ? value : DEFAULT_BUTTON_LAYOUT
      resolve(layout)
      buttonLayout = Promise.resolve(layout)
      for (const listener of listeners) listener(layout)
    }, () => resolve(DEFAULT_BUTTON_LAYOUT))
  })
  return buttonLayout
}

/**
 * @param {(layout: string) => void} listener
 * @returns {() => void} unsubscribe
 */
export function onWindowButtonLayoutChanged(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
