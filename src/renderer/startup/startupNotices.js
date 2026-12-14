import { dismissAutoSyncNotice, showAutoSyncNoticeOnce } from '../helpers/sync-auto-sync-notice'
import { dismissNotice, showNoticeOnce } from '../helpers/oneTimeNotice'
import { showToast } from '../helpers/utils'

const isAndroid = process.env.IS_CAPACITOR && !process.env.IS_IOS

/**
 * Asks users whose earlier version synced only on request whether to turn on
 * automatic sync, see shouldShowAutoSyncNotice.
 * @param {import('vuex').Store} store
 * @param {(key: string) => string} t
 */
export function showPreviousAutoSyncNotice(store, t) {
  showAutoSyncNoticeOnce(release => {
    const dismissNotice = () => {
      dismissAutoSyncNotice()
      release()
    }
    showToast({
      message: t('Settings.Sync Settings.Previous Auto Sync Notice'),
      time: Infinity,
      dismissible: false,
      icon: ['fas', 'arrows-rotate'],
      verticalButtons: true,
      buttons: [{
        label: t('Dismiss'),
        icon: ['fas', 'xmark'],
        action: dismissNotice,
      }, {
        label: t('Settings.Sync Settings.Enable Automatic Sync'),
        icon: ['fas', 'arrows-rotate'],
        primary: true,
        action: async () => {
          try {
            await store.dispatch('setSyncServerAutoSync', true)
            dismissNotice()
          } catch (error) {
            showToast({ message: error.message, icon: ['fas', 'circle-exclamation'] })
          } finally {
            release()
          }
        },
      }],
    })
  })
}

// Custom ROMs often ship a WebView that the Play Store does not update. Older
// than the build targets (_scripts/rspack/minimizers.js), its layout and colors break.
const outdatedWebViewVersion = (() => {
  if (!isAndroid) return null
  const version = Number(/\bChrome\/(\d+)\./.exec(navigator.userAgent)?.[1])
  return version > 0 && version < process.env.MIN_CHROME_VERSION ? version : null
})()

/**
 * Warns once per version about an Android WebView older than the build targets.
 * @param {(key: string, values?: object) => string} t
 */
export function showOutdatedWebViewNotice(t) {
  if (outdatedWebViewVersion === null) return
  // Told again after an update that is still too old
  const storageKey = `opentubex.outdated-webview-notice.${outdatedWebViewVersion}`
  showNoticeOnce(storageKey, release => {
    showToast({
      message: t('Outdated WebView', { version: outdatedWebViewVersion, minimum: process.env.MIN_CHROME_VERSION }),
      time: Infinity,
      dismissible: false,
      icon: ['fas', 'triangle-exclamation'],
      buttons: [{
        label: t('Dismiss'),
        icon: ['fas', 'xmark'],
        primary: true,
        action: () => {
          dismissNotice(storageKey)
          release()
        },
      }],
    })
  })
}
