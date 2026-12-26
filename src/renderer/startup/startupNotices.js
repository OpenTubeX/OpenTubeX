import { AUTO_SYNC_NOTICE_KEY } from '../helpers/sync-auto-sync-notice'
import { reportOutdatedWebViewStarted } from '../helpers/androidUi'
import { dismissNotice, showNoticeOnce } from '../helpers/oneTimeNotice'
import { showToast } from '../helpers/utils'

const isAndroid = process.env.IS_ANDROID

/**
 * Asks users whose earlier version synced only on request whether to turn on
 * automatic sync, see shouldShowAutoSyncNotice.
 * @param {import('vuex').Store} store
 * @param {(key: string) => string} t
 */
export function showPreviousAutoSyncNotice(store, t) {
  showNoticeOnce(AUTO_SYNC_NOTICE_KEY, release => {
    const dismiss = () => {
      dismissNotice(AUTO_SYNC_NOTICE_KEY)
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
        action: dismiss,
      }, {
        label: t('Settings.Sync Settings.Enable Automatic Sync'),
        icon: ['fas', 'arrows-rotate'],
        primary: true,
        action: async () => {
          try {
            await store.dispatch('setSyncServerAutoSync', true)
            dismiss()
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

// MainActivity warns about a WebView older than the build targets
// (_scripts/rspack/minimizers.js) on every launch until the renderer has
// started on it, because the oldest ones cannot run the renderer at all.
const outdatedWebView = isAndroid && (() => {
  const version = Number(/\bChrome\/(\d+)\./.exec(navigator.userAgent)?.[1])
  return version > 0 && version < process.env.MIN_CHROME_VERSION
})()

/** Tells MainActivity that this outdated WebView runs the renderer, so it warns only once. */
export function reportOutdatedWebViewStart() {
  if (!outdatedWebView) return
  reportOutdatedWebViewStarted().catch(error => console.warn('Could not report the outdated WebView', error))
}
