import { canTryNativeAlpha } from '../helpers/androidAppUpdate'
import { reportOutdatedWebViewStarted } from '../helpers/androidUi'
import { dismissNotice, showNoticeOnce } from '../helpers/oneTimeNotice'
import { showToast } from '../helpers/utils'
import { toDateKey } from '../helpers/watchStatsPeriods'

const isAndroid = process.env.IS_ANDROID

const DONATION_NOTICE_KEY = 'opentubex.donation-notice'
const NATIVE_ALPHA_NOTICE_KEY = 'opentubex.native-alpha-notice'
const USED_DAYS_KEY = 'opentubex.used-days'
const DONATION_NOTICE_USED_DAYS = 10

/** Counts today as a day the app was used. @returns {number} the days so far */
function countUsedDay() {
  const today = toDateKey(new Date())
  // Stored as the number of days and the last one, such as `3 2026-01-31`
  const [days, lastDay] = (localStorage.getItem(USED_DAYS_KEY) ?? '').split(' ')
  const previousDays = Number.parseInt(days) || 0
  if (lastDay === today) return previousDays
  localStorage.setItem(USED_DAYS_KEY, `${previousDays + 1} ${today}`)
  return previousDays + 1
}

/**
 * Asks for a donation once on this device, after the app was used on enough days.
 * @param {import('vuex').Store} store
 * @param {(key: string) => string} t
 * @param {() => void} openDonatePage
 */
export function scheduleDonationNotice(store, t, openDonatePage) {
  const check = () => {
    if (document.hidden || localStorage.getItem(DONATION_NOTICE_KEY) === 'done') return
    let usedDays
    try {
      usedDays = countUsedDay()
    } catch (error) {
      // Full storage must not stop the rest of the startup.
      console.error('Failed to count the used day', error)
      return
    }
    if (
      usedDays < DONATION_NOTICE_USED_DAYS ||
      store.getters.getTutorialStep !== null ||
      // The buttons would make the toast count as important.
      store.getters.getOnlyShowImportantToasts ||
      store.getters.getExternalLinkHandling === 'doNothing'
    ) return

    showNoticeOnce(DONATION_NOTICE_KEY, release => {
      showToast({
        message: t('Donation Notice'),
        time: Infinity,
        icon: ['fas', 'heart'],
        buttons: [
          { label: t('Dismiss'), icon: ['fas', 'xmark'] },
          { label: t('About.Donate'), icon: ['fas', 'heart'], primary: true, action: openDonatePage },
        ],
        onClose: () => {
          dismissNotice(DONATION_NOTICE_KEY)
          release()
        },
      })
    })
  }
  check()
  // The app can stay open for days, and its window visible all that time.
  document.addEventListener('visibilitychange', check)
  window.addEventListener('focus', check)
}

/**
 * Invites Nightly users on Android once to try the alpha of the native app.
 * @param {import('vuex').Store} store
 * @param {(key: string) => string} t
 * @param {() => void} openAlphaPage
 */
export async function showNativeAlphaNotice(store, t, openAlphaPage) {
  if (!isAndroid || localStorage.getItem(NATIVE_ALPHA_NOTICE_KEY) === 'done') return
  try {
    if (!await canTryNativeAlpha()) return
  } catch (error) {
    console.error('Failed to check whether the native alpha runs here', error)
    return
  }
  if (
    store.getters.getTutorialStep !== null ||
    // Nobody has tested the alpha on TVs, which rarely have a browser to install it from.
    store.getters.getTelevision ||
    // The buttons would make the toast count as important.
    store.getters.getOnlyShowImportantToasts ||
    store.getters.getExternalLinkHandling === 'doNothing'
  ) return

  showNoticeOnce(NATIVE_ALPHA_NOTICE_KEY, release => {
    showToast({
      message: t('Native Alpha Notice'),
      time: Infinity,
      icon: ['fas', 'flask'],
      buttons: [
        { label: t('Dismiss'), icon: ['fas', 'xmark'] },
        { label: t('Try Native Alpha'), icon: ['fas', 'arrow-up-right-from-square'], primary: true, action: openAlphaPage },
      ],
      onClose: () => {
        dismissNotice(NATIVE_ALPHA_NOTICE_KEY)
        release()
      },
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
