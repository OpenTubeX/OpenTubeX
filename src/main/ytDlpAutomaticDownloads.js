import { redactDiagnosticText } from '../diagnosticLog'
import { AUTOMATIC_NUMBER_LIMITS, automaticNumber } from '../ytDlpArguments'
import { toFiniteNumber } from '../ytDlpMetadata'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, net, Notification } from 'electron'
import { readSetting } from './settings'
import { TabManager } from './tabs/TabManager'
import { IpcChannels } from '../constants'
import { supportsNativeNotifications } from './nativeNotifications'
import { getDownloadTarget, isThumbnailUrl } from '../notificationHistory'
import { loadNotificationImage } from './notificationImage'
import { ensureYtDlp, pushProxyArgument } from './ytDlpBinaries'
import { isVideoId } from '../sharedUtils'
import { getDownloadTemplateOptions, parseCustomDownloadTemplates } from '../renderer/helpers/downloadTemplates'

/** @typedef {import('./ytDlpDownloads').YtDlpDownloadPayload} YtDlpDownloadPayload */

const execFileAsync = promisify(execFile)

const CHANNEL_ID_REGEX = /^UC[\w-]{22}$/
const AUTOMATIC_DISCOVERY_CACHE_TTL_MS = 60_000
const AUTOMATIC_DISCOVERY_TIMEOUT_MS = 15_000
const AUTOMATIC_METADATA_TIMEOUT_MS = 30_000
const AUTOMATIC_METADATA_MAX_BUFFER = 1024 * 1024
const AUTOMATIC_DISCOVERY_E2E_FIXTURE = 'automatic-download-discovery.xml'
const AUTOMATIC_TITLE_TERM_LIMIT = 20
const AUTOMATIC_TITLE_TERM_LENGTH_LIMIT = 100

const automaticDiscoveryCache = new Map()
const activeDownloadNotifications = new Set()

/** @type {ReturnType<typeof import('./notificationHistory').createNotifier> | null} */
let notify = null
/** @type {(window: import('electron').BrowserWindow) => void} */
let showWindow = window => window.show()
/** @type {() => Promise<import('electron').BrowserWindow | null>} */
let getWindow = async () => null

/**
 * @param {typeof notify} notifier
 * @param {typeof showWindow} showNotifiedWindow brings a window to the front, also from the tray
 * @param {typeof getWindow} getNotifiedWindow opens a window when there is none
 */
export function setAutomaticDownloadNotifier(notifier, showNotifiedWindow, getNotifiedWindow) {
  notify = notifier
  showWindow = showNotifiedWindow
  getWindow = getNotifiedWindow
}

export function showAutomaticDownloadNotification(payload, phase, downloadId = null) {
  if (payload.automatic !== true) {
    return
  }

  const title = payload.notification?.[`${phase}Title`]
  const body = payload.notification?.[`${phase}Body`]
  if (typeof title !== 'string' || title.length === 0 || title.length > 200 ||
    typeof body !== 'string' || body.length === 0 || body.length > 500) {
    return
  }

  const thumbnail = isThumbnailUrl(payload.notification?.thumbnail) ? payload.notification.thumbnail : undefined
  const target = getDownloadTarget(phase, payload.videoId, downloadId)
  const showSystemNotification = isWanted => showDownloadSystemNotification({ title, body, thumbnail, target }, isWanted)
  notify({ title, body, thumbnail, target, showSystemNotification })
    .catch(error => console.error('Failed to show an automatic download notification', error))
}

/**
 * @param {{ title: string, body: string, thumbnail?: string, target: import('../notificationHistory').NotificationHistoryTarget }} download
 * @param {() => boolean} isWanted whether notifications still show once the thumbnail loaded
 */
export async function showDownloadSystemNotification({ title, body, thumbnail, target }, isWanted) {
  if (!supportsNativeNotifications(Notification)) return

  const icon = await loadNotificationImage(thumbnail)
  // The notification mode may have changed while the thumbnail loaded.
  if (!isWanted()) return
  const notification = new Notification({ title, body, ...(icon ? { icon } : {}) })
  activeDownloadNotifications.add(notification)
  notification.once('close', () => activeDownloadNotifications.delete(notification))
  notification.once('click', () => {
    activeDownloadNotifications.delete(notification)
    openDownloadTarget(target).catch(error => console.error('Failed to open a download from its notification', error))
  })
  notification.show()
  return notification
}

/** @param {import('../notificationHistory').NotificationHistoryTarget} target */
async function openDownloadTarget(target) {
  const browserWindow = await getWindow()
  if (!browserWindow) return
  showWindow(browserWindow)
  const tabManager = TabManager.getForWindow(browserWindow.id)
  // A window that opened for this only listens once its page loaded.
  await tabManager?.waitForInitialPresentation()
  if (browserWindow.isDestroyed()) return
  if (target.path === '/downloads') {
    browserWindow.webContents.send(IpcChannels.SHOW_SETTINGS_WINDOW, { view: 'downloads' })
  } else {
    await tabManager?.createTabWithPreference({ route: target.path, query: target.query, makeActive: true })
  }
}

/**
 * Loads recent video IDs for a channel from a main-process-owned source. This
 * prevents a renderer from turning a persisted channel rule into permission to
 * download an arbitrary video that was not present in the subscription feed.
 * @param {string} channelId
 * @returns {Promise<Map<string, number> | null>}
 */
async function getAutomaticDiscoveryVideoIds(channelId) {
  const cached = automaticDiscoveryCache.get(channelId)
  if (cached?.expiresAt > Date.now()) {
    return cached.videos
  }

  let feed
  if (process.env.OPENTUBEX_E2E_USER_DATA_DIR) {
    try {
      feed = await readFile(join(app.getPath('userData'), AUTOMATIC_DISCOVERY_E2E_FIXTURE), 'utf8')
    } catch {
      return null
    }
  } else {
    try {
      const response = await net.fetch(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`,
        { signal: AbortSignal.timeout(AUTOMATIC_DISCOVERY_TIMEOUT_MS) }
      )
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`)
      }
      feed = await response.text()
    } catch (error) {
      console.warn('Could not load the feed for an automatic download', error)
      return null
    }
  }

  const videos = new Map()
  for (const entry of feed.matchAll(/<entry\b[\s\S]*?<\/entry>/g)) {
    const entryChannelId = entry[0].match(/<yt:channelId>([^<]+)<\/yt:channelId>/)?.[1]
    const videoId = entry[0].match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]
    const published = Date.parse(entry[0].match(/<published>([^<]+)<\/published>/)?.[1])
    if (entryChannelId === channelId && isVideoId(videoId) && Number.isFinite(published)) {
      videos.set(videoId, published)
    }
  }

  automaticDiscoveryCache.set(channelId, {
    expiresAt: Date.now() + AUTOMATIC_DISCOVERY_CACHE_TTL_MS,
    videos
  })
  return videos
}

/**
 * Verifies a candidate directly when YouTube's RSS feed has not indexed it
 * yet. Keep this check in the main process so a renderer cannot authorize an
 * arbitrary video by supplying its own channel or publication metadata.
 * @param {string} videoId
 * @param {string} channelId
 * @returns {Promise<number | null>} publication time in milliseconds
 */
async function getAutomaticVideoPublishedAt(videoId, channelId) {
  const ytDlp = await ensureYtDlp()
  if ('error' in ytDlp) {
    console.error('Could not install yt-dlp for an automatic download', ytDlp.error)
    return null
  }

  const args = [
    '--ignore-config',
    '--flat-playlist',
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--no-progress',
    '--socket-timeout',
    '15'
  ]
  await pushProxyArgument(args)
  args.push(`https://www.youtube.com/watch?v=${videoId}`)

  let info
  try {
    const { stdout } = await execFileAsync(ytDlp.executable, args, {
      timeout: AUTOMATIC_METADATA_TIMEOUT_MS,
      maxBuffer: AUTOMATIC_METADATA_MAX_BUFFER,
      windowsHide: true
    })
    info = JSON.parse(stdout)
  } catch (error) {
    // yt-dlp's output can name the proxy with its credentials, and a failed run's message always does
    console.error('Could not check a video for an automatic download',
      redactDiagnosticText(String(error.stderr?.trim() || error.signal || error.code || error.message)))
    return null
  }

  if (info === null || typeof info !== 'object' || Array.isArray(info)) {
    return null
  }

  const publishedAt = toFiniteNumber(info.timestamp)
  return info.id === videoId && info.channel_id === channelId && publishedAt !== null
    ? publishedAt * 1000
    : null
}

function automaticTitleTerms(value) {
  return typeof value === 'string'
    ? value.split(',')
        .map(term => term.trim().slice(0, AUTOMATIC_TITLE_TERM_LENGTH_LIMIT))
        .filter(Boolean)
        .slice(0, AUTOMATIC_TITLE_TERM_LIMIT)
    : []
}

/**
 * Rebuilds automatic-only options from settings owned by the main process.
 * A renderer-provided `automatic` flag alone must never waive the activation
 * boundary or select arbitrary yt-dlp arguments.
 * @param {YtDlpDownloadPayload} payload
 * @param {boolean} [discoveryPreviouslyAuthorized]
 * @returns {Promise<YtDlpDownloadPayload | null>}
 */
export async function authorizeAutomaticDownload(payload, discoveryPreviouslyAuthorized = false) {
  if (typeof payload.channelId !== 'string' || !CHANNEL_ID_REGEX.test(payload.channelId) ||
    !isVideoId(payload.videoId)) {
    return null
  }

  let rules
  try {
    rules = JSON.parse(await readSetting('ytDlpAutomaticDownloadRules') || '{}')
  } catch {
    return null
  }
  if (rules === null || typeof rules !== 'object' || Array.isArray(rules) ||
    !Object.hasOwn(rules, payload.channelId)) {
    return null
  }

  const rule = rules[payload.channelId]
  if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) {
    return null
  }
  const template = typeof rule.template === 'string' && rule.template !== '' ? rule.template : 'video:best'
  if (payload.template !== template) {
    return null
  }

  const mediaTypeAllowed = payload.automaticMediaType === 'short'
    ? rule.includeShorts === true
    : payload.automaticMediaType === 'livestream'
      ? rule.includeLivestreams === true
      : payload.automaticMediaType === 'video' && rule.includeVideos !== false
  if (!mediaTypeAllowed) {
    return null
  }

  const templateOptions = getDownloadTemplateOptions(template, parseCustomDownloadTemplates(await readSetting('ytDlpDownloadTemplates')))
  if (templateOptions === null) {
    return null
  }

  if (!discoveryPreviouslyAuthorized) {
    let discoveredVideos = await getAutomaticDiscoveryVideoIds(payload.channelId)
    const enabledAt = automaticNumber(rule.enabledAt, Number.MAX_SAFE_INTEGER)
    let publishedAt = discoveredVideos?.get(payload.videoId) ?? null
    if (enabledAt !== null && publishedAt === null) {
      publishedAt = await getAutomaticVideoPublishedAt(payload.videoId, payload.channelId)
      if (publishedAt !== null) {
        if (discoveredVideos === null) {
          discoveredVideos = new Map()
          automaticDiscoveryCache.set(payload.channelId, {
            expiresAt: Date.now() + AUTOMATIC_DISCOVERY_CACHE_TTL_MS,
            videos: discoveredVideos
          })
        }
        discoveredVideos.set(payload.videoId, publishedAt)
      }
    }
    if (enabledAt === null || publishedAt === null ||
      Math.floor(publishedAt / 1000) < Math.floor(enabledAt / 1000)) {
      return null
    }
  }

  const sanitizedPayload = {
    videoId: payload.videoId,
    channelId: payload.channelId,
    title: payload.title,
    thumbnail: payload.thumbnail,
    notification: payload.notification
  }
  for (const [key, maximum] of Object.entries(AUTOMATIC_NUMBER_LIMITS)) {
    sanitizedPayload[key] = automaticNumber(rule[key], maximum)
  }
  sanitizedPayload.titleIncludes = automaticTitleTerms(rule.titleIncludes)
  sanitizedPayload.titleExcludes = automaticTitleTerms(rule.titleExcludes)

  // Templates only choose the format. The authorized video and the rule's
  // constraints must win over any other targets a template might contain.
  return {
    ...structuredClone(templateOptions),
    ...sanitizedPayload,
    videoIds: undefined,
    isPlaylist: undefined,
    playlistId: undefined,
    template,
    automatic: true
  }
}
