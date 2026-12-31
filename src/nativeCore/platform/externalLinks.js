// @ts-check
// The app opens links itself, as only a shown activity may start the browser.
import { askApp } from '../shell/app.js'

export const externalLinks = {
  /** @param {string} url */
  open: url => askApp('openExternal', { url }),
}
