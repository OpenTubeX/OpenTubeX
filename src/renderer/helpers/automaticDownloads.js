import { ytDlp } from './ytDlp'
import { supportsYtDlp } from './ytDlpCapabilities'
import store from '../store/index'
import { getDownloadTemplateOptions, parseCustomDownloadTemplates } from './downloadTemplates'
import { getCleanupKinds } from './watchedDownloads'
import { isHistoryEntryWatched } from '../../history'
import {
  matchesAutomaticDownloadRule,
  NO_MEDIA_TEMPLATE,
  normalizeAutomaticDownloadRule,
  parseAutomaticDownloadRules
} from './automaticDownloadRules'
import { automaticThumbnailSavingEnabled, saveAutomaticThumbnails } from './thumbnailSaving'
import { showToastOnAllTabs } from './utils'
import { recordNotification, withThumbnail } from './notificationHistory'
import { getDownloadTarget } from '../../notificationHistory'

// Feed refreshes can overlap across profiles and views. Keep a session-level
// guard in addition to the persistent download history in the main process.
const scheduledVideoIds = new Set()

/**
 * Failed or canceled downloads may be retried by a later feed refresh. The
 * main-process history remains the source of truth for terminal deduplication.
 * @param {object} download
 */
export function releaseAutomaticDownloadSchedule(download) {
  if (download?.automatic === true && ['failed', 'cancelled'].includes(download.status)) {
    scheduledVideoIds.delete(download.videoId)
  }
}

// A removed download has no record anymore, but its video stays new in the
// feeds until it is watched or marked as seen, also after a restart.
const REMOVED_STORAGE_KEY = 'removedAutomaticDownloads'
const MAX_REMOVED_VIDEOS = 1000

/**
 * iOS only keeps the flag in the payload.
 * @param {object | undefined} download
 */
function isAutomaticDownload(download) {
  return download?.automatic === true || download?.retryPayload?.automatic === true
}

/** @returns {string[]} */
function readRemovedVideoIds() {
  try {
    const videoIds = JSON.parse(localStorage.getItem(REMOVED_STORAGE_KEY))
    return Array.isArray(videoIds) ? videoIds : []
  } catch (error) {
    console.warn('Could not read the removed automatic downloads', error)
    return []
  }
}

/**
 * Keeps later feed refreshes from downloading the video of a removed automatic
 * download again. Failed and canceled ones may be retried, like before their
 * removal.
 * @param {object | undefined} download the record before its removal
 */
export function keepAutomaticDownloadRemoved(download) {
  if (!isAutomaticDownload(download) || !download.videoId || ['failed', 'cancelled'].includes(download.status)) return
  const videoIds = new Set(readRemovedVideoIds())
  videoIds.add(download.videoId)
  try {
    localStorage.setItem(REMOVED_STORAGE_KEY, JSON.stringify([...videoIds].slice(-MAX_REMOVED_VIDEOS)))
  } catch (error) {
    console.warn('Could not save the removed automatic download', error)
  }
}

/**
 * Adds channels with automatic rules to the set fetched for a subscription
 * feed, even when the current profile filters those channels out.
 * @param {{ id: string }[]} activeSubscriptions
 * @param {'videos' | 'shorts' | 'live'} source
 */
export function includeAutomaticDownloadChannels(activeSubscriptions, source) {
  const downloadsMedia = mediaDownloadsEnabled()
  const savesThumbnails = automaticThumbnailSavingEnabled()
  if (!downloadsMedia && !savesThumbnails) {
    return activeSubscriptions
  }

  const rules = parseAutomaticDownloadRules(store.getters.getYtDlpAutomaticDownloadRules)
  const automaticChannelIds = new Set(Object.entries(rules)
    .filter(([, rawRule]) => {
      const rule = normalizeAutomaticDownloadRule(rawRule)
      if (!(downloadsMedia && rule.template !== NO_MEDIA_TEMPLATE) && !(savesThumbnails && rule.saveThumbnail)) return false
      if (source === 'shorts') return rule.includeShorts
      if (source === 'live') return rule.includeLivestreams
      return rule.includeVideos || rule.includeLivestreams
    })
    .map(([channelId]) => channelId))
  if (automaticChannelIds.size === 0) {
    return activeSubscriptions
  }

  const includedIds = new Set(activeSubscriptions.map(channel => channel.id))
  const allSubscriptions = store.getters.getAllRootSubscriptions
  return [
    ...activeSubscriptions,
    ...allSubscriptions.filter(channel => automaticChannelIds.has(channel.id) && !includedIds.has(channel.id))
  ]
}

function mediaDownloadsEnabled() {
  return supportsYtDlp && store.getters.getEnableDownloads
}

function getThumbnail(video) {
  return video.thumbnailUrl ?? video.videoThumbnails?.at(-1)?.url ?? video.thumbnail ?? ''
}

/**
 * Starts eligible automatic downloads discovered by a subscription refresh,
 * and saves the thumbnails the channel's rule asks for.
 * @param {{ id: string, name?: string }} channel
 * @param {object[]} videos
 * @param {'videos' | 'shorts' | 'live'} source
 * @param {(key: string, values?: object) => string} t
 * @param {string | null} refreshOwnerTabId
 */
export async function startAutomaticDownloadsForChannel(channel, videos, source, t, refreshOwnerTabId) {
  if (!Array.isArray(videos)) {
    return
  }
  // Only what the channel lists, not the older uploads that the cache keeps
  videos = videos.filter(video => video?.lastListedAt === undefined)

  const rawRule = parseAutomaticDownloadRules(store.getters.getYtDlpAutomaticDownloadRules)[channel.id]
  if (!rawRule) {
    return
  }

  const rule = normalizeAutomaticDownloadRule(rawRule)
  // Thumbnails save in the background, so they don't hold up the refresh.
  saveAutomaticThumbnails(channel, videos, source, rule).catch(error => console.error(error))
  if (!mediaDownloadsEnabled() || rule.template === NO_MEDIA_TEMPLATE) {
    return
  }
  const customTemplates = parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates)
  const templateOptions = getDownloadTemplateOptions(rule.template, customTemplates)
  if (templateOptions === null) {
    console.warn(`Automatic download template no longer exists for ${channel.id}: ${rule.template}`)
    return
  }

  const existingDownloads = Object.values(store.getters.getYtDlpDownloads)
  const knownVideoIds = new Set(existingDownloads
    .filter(download => !['failed', 'cancelled'].includes(download.status))
    .map(download => download.videoId)
    .concat(readRemovedVideoIds()))
  // Trying a failed one again replaces its record. The desktop app and Android do that themselves.
  const failedDownloadIds = new Map(process.env.IS_IOS
    ? existingDownloads
        .filter(download => isAutomaticDownload(download) && ['failed', 'cancelled'].includes(download.status))
        .map(download => [download.videoId, download.id])
    : [])
  const candidates = videos.filter(video => matchesAutomaticDownloadRule(video, source, rule) &&
    !scheduledVideoIds.has(video.videoId) && !knownVideoIds.has(video.videoId))
  // The cleanup removed the downloads of watched videos, which would otherwise download again
  const skipWatched = getCleanupKinds(store.getters).videos
  if (skipWatched && candidates.length > 0) {
    await store.dispatch('ensureHistoryEntries', candidates.map(video => video.videoId))
  }

  for (const video of candidates) {
    if (scheduledVideoIds.has(video.videoId) ||
      (skipWatched && isHistoryEntryWatched(store.getters.getHistoryCacheById[video.videoId]))) {
      continue
    }
    // The user can have retried or removed it while the earlier videos started
    const failedDownload = store.getters.getYtDlpDownloads[failedDownloadIds.get(video.videoId)]
    if (failedDownload && !['failed', 'cancelled'].includes(failedDownload.status)) continue

    scheduledVideoIds.add(video.videoId)
    const title = video.title || video.videoId
    const automaticMediaType = source === 'shorts'
      ? 'short'
      : source === 'live' || video.liveNow === true ? 'livestream' : 'video'
    let result
    try {
      result = await ytDlp.ytDlpDownload({
        ...templateOptions,
        videoId: video.videoId,
        title,
        thumbnail: getThumbnail(video),
        template: rule.template,
        automatic: true,
        channelId: channel.id,
        automaticMediaType,
        refreshOwnerTabId,
        minDurationSeconds: rule.minDurationSeconds,
        maxDurationSeconds: rule.maxDurationSeconds,
        minFileSizeMb: rule.minFileSizeMb,
        maxFileSizeMb: rule.maxFileSizeMb,
        maxAgeDays: rule.maxAgeDays,
        notification: {
          startedTitle: t('Downloads.Automatic Download Started'),
          startedBody: t('Downloads.Automatic Download Started Body', { title, channel: channel.name || channel.id }),
          completedTitle: t('Downloads.Automatic Download Complete'),
          completedBody: t('Downloads.Download Complete Template', { title }),
          failedTitle: t('Downloads.Automatic Download Failed'),
          failedBody: t('Downloads.Download Failed Template', { title }),
          // Follows the thumbnail settings, unlike the download's own artwork.
          ...withThumbnail(video.videoId)
        }
      }, failedDownload?.id)
    } catch (error) {
      result = { error }
    }

    if (result == null || 'error' in result) {
      // The main process logged why it refused the download
      if (result) console.error('Automatic download could not start', result.error)
      scheduledVideoIds.delete(video.videoId)
      const message = t('Downloads.Automatic Download Could Not Start', { title })
      showToastOnAllTabs(message, 5000, ['fas', 'circle-exclamation'])
      recordNotification({
        ...getDownloadTarget('failed', video.videoId, null),
        title: t('Downloads.Automatic Download Failed'),
        body: message,
        ...withThumbnail(video.videoId)
      })
    }
  }
}
