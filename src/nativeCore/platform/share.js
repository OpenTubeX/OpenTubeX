// @ts-check
// The system's share sheet needs the app's activity.
import { askApp } from '../shell/app.js'

export const share = {
  isSupported: true,
  /** @param {string} url */
  shareLink: url => askApp('share', { url }),
}
