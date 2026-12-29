// @ts-check
// What fills the storage, and clearing it, like StorageSettings.vue.
import { MAIN_PROFILE_ID } from '../../constants.js'
import { compactAllDatastores } from '../../datastores/handlers/index'
import { clearAndroidCache, getAndroidStorageUsage } from '../../renderer/helpers/androidStorage.js'
import { clearChannelIndex, getChannelIndexStats } from '../../renderer/helpers/channelIndex'
import { factoryReset } from '../../renderer/helpers/factoryReset.js'
import { clearFeedCache } from '../../renderer/helpers/feedCacheStore'
import { formatBytes } from '../../renderer/helpers/fileSize.js'
import { deleteAllTranslationModels, getStoredTranslationFiles } from '../../renderer/helpers/translation/deviceTranslation'
import { formatNumber } from '../../renderer/helpers/utils'
import { ytDlp } from '../../renderer/helpers/ytDlp.js'
import store from '../../renderer/store/index'
import { locale, t, toastDone, toastError } from './settingsText.js'

/** The parts with a segment of their own. The rest share one, so that the chart stays readable at a glance. */
const MAX_CHART_PARTS = 7

/** @typedef {Record<string, number | null | undefined>} Usage bytes by what uses them, not a number when unknown */
/** @typedef {{ key: string, label: string, hint?: string, bytes: number, isExact: boolean, color?: number }} Part */

/** @param {Usage} usage @param {string[]} keys */
function measure(usage, keys) {
  const known = keys.map(key => usage[key]).filter(bytes => typeof bytes === 'number' && Number.isFinite(bytes))
  return { bytes: /** @type {number[]} */ (known).reduce((sum, bytes) => sum + bytes, 0), isExact: known.length === keys.length }
}

/** @param {Usage} usage @returns {Part[]} */
function chartParts(usage) {
  /** @param {string} key @param {string} label @param {string[]} keys @param {{ hint?: string, color?: number }} [options] */
  const part = (key, label, keys, options) => ({ key, label, ...measure(usage, keys), ...options })
  // The feeds are in the page's storage, where their size is not always known.
  const measuresFeeds = measure(usage, ['subscriptionCache']).isExact
  // The usually largest parts keep their color, and the others take those that are left.
  const parts = [
    part('channel-index', t('Settings.Storage Settings.Channel Index'), ['channelIndex'], { color: 1 }),
    part('video-metadata', t('Settings.Privacy Settings.Cache Video Metadata'), ['videoMetadata'], { color: 2 }),
    part('watch-history', t('Settings.Storage Settings.Watch History'), ['history', 'watchStats'], { color: 5 }),
    part('language-models', t('Settings.Storage Settings.Language Models'), ['languageModels'], { color: 4 }),
    part('tab-images', t('Settings.Storage Settings.Tab Image Cache'), ['tabPreviews']),
    part('recommendations', t('Settings.Storage Settings.Recommendation Data'), ['recommendations']),
    part('search-history', t('Settings.Storage Settings.Search History'), ['searchHistory']),
    part('profiles', t('Settings.Storage Settings.Subscriptions And Profiles'), ['profiles']),
    part('playlists', t('Playlists'), ['playlists']),
    part('comment-pins', t('Settings.Storage Settings.Comment Pins'), ['commentPins']),
    part('settings', t('Settings.Storage Settings.Settings Data'), ['settings']),
    part('tab-sessions', t('Settings.Storage Settings.Tab Sessions'), ['tabSessions']),
    part('live-reminders', t('Settings.Storage Settings.Live Reminders'), ['liveReminders']),
    part('downloads', t('Settings.Storage Settings.Unfinished Downloads'), ['unfinishedDownloads'],
      { hint: t('Settings.Storage Settings.Unfinished Downloads Description'), color: 6 }),
    part('browser-caches', t('Settings.Storage Settings.Browser Caches'), ['androidCache'], { hint: t('Settings.Storage Settings.Browser Caches Hint'), color: 3 }),
    ...(measuresFeeds ? [part('subscription-cache', t('Settings.Storage Settings.Subscription Feed Cache'), ['subscriptionCache'], { color: 7 })] : []),
    part('download-tools', t('Settings.Storage Settings.Download Tools'), ['downloadTools'], { hint: t('Settings.Storage Settings.Download Tools Hint') }),
  ]
  // The page's storage without what it holds of other parts, such as the language models.
  const page = part('browser-runtime', t('Settings.Storage Settings.Browser Runtime Data'), measuresFeeds ? ['webViewData'] : ['webViewData', 'feedCache'], {
    hint: measuresFeeds ? t('Settings.Storage Settings.Browser Runtime Data Hint') : t('Settings.Storage Settings.WebView Data Hint'),
  })
  const heldParts = measure(usage, measuresFeeds ? ['languageModels', 'indexedDbSubscriptionCache'] : ['languageModels'])
  parts.push({ ...page, bytes: Math.max(0, page.bytes - heldParts.bytes) })

  // The app data that no other part shows. Unmeasured parts would make it an upper bound, not a size.
  const appData = parts.filter(({ key }) => key !== 'browser-caches')
  const total = measure(usage, ['androidAppData'])
  const isExact = total.isExact && appData.every(({ key, isExact: exact }) => exact || key === 'language-models')
  parts.push({
    key: 'other-app-files',
    label: t('Settings.Storage Settings.Other App Files'),
    hint: t('Settings.Storage Settings.Other App Files Hint'),
    bytes: isExact ? Math.max(0, total.bytes - sumBytes(appData)) : 0,
    isExact,
  })
  return parts
}

/** @param {{ bytes: number }[]} parts */
const sumBytes = parts => parts.reduce((sum, { bytes }) => sum + bytes, 0)

/** @param {{ bytes: number, isExact: boolean }} part */
function sizeText({ bytes, isExact }) {
  if (isExact) return formatBytes(bytes)
  return bytes > 0 ? t('Settings.Storage Settings.At Least', { size: formatBytes(bytes) }) : t('Settings.Storage Settings.Not Available')
}

/** @param {number} share */
function shareText(share) {
  const format = new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1 })
  return share < 0.001 ? `<${format.format(0.001)}` : format.format(share)
}

/** The largest parts by size, then one for all others, whose hint lists them. @param {Part[]} parts */
function chart(parts) {
  const total = sumBytes(parts)
  const sorted = parts.filter(({ bytes, isExact }) => bytes > 0 || !isExact).sort((a, b) => b.bytes - a.bytes)
  // Parts of unknown size have nothing to draw.
  const shown = sorted.slice(0, Math.min(MAX_CHART_PARTS, sorted.filter(({ bytes }) => bytes > 0).length))
  const rest = sorted.slice(shown.length)
  const others = rest.length > 1
    ? [{
        key: 'everything-else',
        label: t('Settings.Storage Settings.Everything Else'),
        hint: rest.map(part => `${part.label}: ${sizeText(part)}`).join('\n'),
        bytes: sumBytes(rest),
        isExact: rest.every(({ isExact }) => isExact),
      }]
    : rest
  const freeColors = Array.from({ length: MAX_CHART_PARTS }, (_, index) => index + 1).filter(color => shown.every(part => part.color !== color))
  return {
    total: sizeText({ bytes: total, isExact: parts.every(({ isExact }) => isExact) }),
    // Color 0 is the neutral one of what has no segment of its own.
    parts: [...shown.map(part => ({ ...part, color: part.color ?? freeColors.shift() ?? 0 })), ...others.map(part => ({ ...part, color: 0 }))].map(part => ({
      key: part.key,
      label: part.label,
      hint: part.hint ?? null,
      color: part.color,
      bytes: part.bytes,
      size: sizeText(part),
      share: part.bytes > 0 ? shareText(part.bytes / total) : '',
    })),
  }
}

/** @param {number} tabPreviews */
async function measureUsage(tabPreviews) {
  const unknown = (/** @type {string} */ what) => (/** @type {unknown} */ error) => {
    console.error(`Could not measure ${what}`, error)
    return null
  }
  const [app, languageModels, index] = await Promise.all([
    getAndroidStorageUsage(),
    getStoredTranslationFiles().then(({ models, engineSize }) => models.reduce((/** @type {number} */ sum, /** @type {any} */ { size }) => sum + size, engineSize))
      .catch(unknown('the language models')),
    getChannelIndexStats().catch(unknown('the channel index')),
  ])
  return { usage: /** @type {Usage} */ ({ ...app, tabPreviews, languageModels }), index }
}

/** What each item of the settings measures. */
const ITEM_KEYS = /** @type {Record<string, string[]>} */ ({
  unfinishedDownloads: ['unfinishedDownloads'],
  subscriptionFeedCache: ['subscriptionCache'],
  channelIndex: ['channelIndex'],
  browserCaches: ['androidCache'],
  tabImageCache: ['tabPreviews'],
  languageModels: ['languageModels'],
  watchHistory: ['history', 'watchStats'],
  recommendationData: ['recommendations'],
  searchHistoryData: ['searchHistory'],
  subscriptionsAndProfiles: ['profiles'],
  playlistsData: ['playlists'],
  commentPins: ['commentPins'],
  settingsData: ['settings'],
  tabSessions: ['tabSessions'],
  liveReminders: ['liveReminders'],
})

/** @param {Usage} usage */
function items(usage) {
  return Object.fromEntries(Object.entries(ITEM_KEYS).map(([item, keys]) => {
    const { bytes, isExact } = measure(usage, keys)
    // The library is measured, but not all that is kept in the page's storage.
    const size = isExact
      ? formatBytes(bytes)
      : ['tabImageCache', 'browserCaches', 'unfinishedDownloads', 'languageModels'].includes(item)
          ? t('Settings.Storage Settings.Not Available')
          : t('Settings.Storage Settings.Included In Category', { category: t('Settings.Storage Settings.Browser Runtime Data') })
    return [item, { size, isEmpty: isExact && bytes === 0 }]
  }))
}

/** @param {Promise<unknown>} cleanup */
async function mustSucceed(cleanup) {
  if (!await cleanup) throw new Error('The cleanup was rejected')
}

/** Clears the cached feeds of channels that no other profile follows. @param {any[]} profiles */
async function clearFeedsOf(profiles) {
  const cleared = new Set(profiles.map(({ _id }) => _id))
  const followedElsewhere = new Set(store.getters.getProfileList
    .filter((/** @type {any} */ profile, /** @type {number} */ index) => (index === 0 || profile.separate === true) && !cleared.has(profile._id))
    .flatMap((/** @type {any} */ { subscriptions }) => subscriptions.map((/** @type {any} */ { id }) => id)))
  const channels = profiles.flatMap(({ subscriptions }) => subscriptions.map((/** @type {any} */ { id }) => id))
  await mustSucceed(store.dispatch('clearSubscriptionsCacheForManyChannels', channels.filter(id => !followedElsewhere.has(id))))
}

/**
 * Only affects the data of the active profile: the subscriptions of a separate
 * one, or the profiles that share theirs.
 */
async function removeSubscriptionsAndProfiles() {
  const profiles = store.getters.getProfileList
  if (store.getters.getActiveDataScope !== null) {
    const profile = store.getters.getActiveProfile
    // The feeds go first, so that a failure leaves both for another try.
    await clearFeedsOf([profile])
    // Only the channels go, so details saved meanwhile, such as bookmarks, stay.
    await mustSucceed(store.dispatch('removeChannelFromProfiles', {
      channelIds: profile.subscriptions.map((/** @type {any} */ { id }) => id), profileIds: [profile._id],
    }))
    return
  }
  // Separate profiles keep the cached feeds of channels that they follow too.
  const hasSeparateProfiles = profiles.some((/** @type {any} */ { separate }) => separate === true)
  if (hasSeparateProfiles) await clearFeedsOf([profiles[0]])
  await store.dispatch('updateActiveProfile', MAIN_PROFILE_ID)
  const results = await Promise.all(profiles.filter((/** @type {any} */ { separate }) => separate !== true).map((/** @type {any} */ profile) => (
    profile._id === MAIN_PROFILE_ID
      ? store.dispatch('updateProfile', { ...profile, subscriptions: [] })
      : store.dispatch('removeProfile', profile._id)
  )))
  await mustSucceed(Promise.resolve(results.every(Boolean)))
  if (!hasSeparateProfiles) await mustSucceed(store.dispatch('clearSubscriptionsCache'))
}

/** By the item and the position of its button in the settings tree. @type {Record<string, () => unknown>} */
const CLEANUPS = {
  partialDownloads: () => mustSucceed(ytDlp.ytDlpDeletePartialFiles()),
  subscriptionFeeds: () => Promise.all([mustSucceed(store.dispatch('clearSubscriptionsCache')), clearFeedCache()]),
  channelIndex: clearChannelIndex,
  sessionSearches: () => store.dispatch('clearSessionSearchHistory'),
  cache: () => mustSucceed(clearAndroidCache()),
  // The app deletes them itself before it calls.
  tabImages: () => {},
  languageModels: deleteAllTranslationModels,
  watchHistory: () => mustSucceed(store.dispatch('removeAllHistory')),
  watchStatistics: () => mustSucceed(store.dispatch('clearWatchStats')),
  recommendations: () => store.dispatch('resetRecommendations'),
  searchHistory: () => mustSucceed(store.dispatch('removeAllSearchHistoryEntries')),
  subscriptionsAndProfiles: removeSubscriptionsAndProfiles,
  playlists: async () => {
    await mustSucceed(store.dispatch('removeAllPlaylists'))
    // Creates the default playlists as on a fresh start; the first one becomes the quick bookmark target.
    await store.dispatch('grabAllPlaylists')
  },
}

export const settingStorageApi = {
  /**
   * Measures the storage, which takes a moment.
   * @param {{ tabPreviews: number }} input the bytes of the pictures that the app keeps of its tabs
   */
  'settings.storage': async ({ tabPreviews }) => {
    try {
      const { usage, index } = await measureUsage(tabPreviews)
      const searches = store.getters.getSessionSearchHistory.length
      return {
        ...chart(chartParts(usage)),
        items: {
          ...items(usage),
          ...(index && { channelIndex: { ...items(usage).channelIndex, isEmpty: index.documents === 0 } }),
          sessionSearchCache: { size: t('Settings.Storage Settings.In Memory'), isEmpty: searches === 0 },
        },
        descriptions: {
          channelIndex: t('Settings.Storage Settings.Channel Index Description', {
            channels: t('Global.Counts.Channel Count', { count: formatNumber(index?.channels ?? 0) }, index?.channels ?? 0),
          }),
          sessionSearchCache: t('Settings.Storage Settings.Session Search Cache Description', { count: searches }, searches),
        },
      }
    } catch (error) {
      console.error('Failed to calculate the storage usage', error)
      throw new Error(t('Settings.Storage Settings.Failed To Read Storage'), { cause: error })
    }
  },
  /** @param {{ what: string }} input */
  'settings.clearStorage': async ({ what }) => {
    try {
      try {
        await CLEANUPS[what]()
      } finally {
        // Frees the space on disk that the removed entries used.
        await mustSucceed(compactAllDatastores())
      }
      toastDone(t('Settings.Storage Settings.Cleanup Complete'), 'trash')
    } catch (error) {
      console.error(`Failed to clean ${what}`, error)
      toastError(t('Settings.Storage Settings.Cleanup Failed'))
    }
  },
  /** Deletes all data and closes the app. */
  'settings.factoryReset': async () => {
    try {
      await factoryReset()
    } catch (error) {
      console.error('The factory reset failed', error)
      toastError(t('Settings.Storage Settings.Cleanup Failed'))
    }
  },
}
