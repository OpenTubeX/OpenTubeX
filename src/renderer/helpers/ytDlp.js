import { historyRepairYtDlpArguments, historyRepairYtDlpError } from '../../historyRepair'
import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { normalizeYtDlpPlaybackCacheMaxEntrySize } from '../../ytDlpPlaybackCacheSettings'
import i18n from '../i18n/index'
import store from '../store/index'
import { getDownloadTemplateOptions } from './downloadTemplates'
import { normalizeAutomaticDownloadRule, parseAutomaticDownloadRules } from './automaticDownloadRules'
import { buildYtDlpDownloadArguments, extractWithRateLimitFallback, isRateLimitedExtraction, playbackClientArguments, playbackSubtitleArguments, playlistDownloadPartLimit, withGlobalSectionsFlag, ytDlpMediaInput } from '../../ytDlpArguments'
import { addBilibiliStreamMirrors } from '../../bilibiliStreamMirrors'
import { EXTERNAL_PLAYBACK_FORMAT_SELECTOR, PLAYBACK_INFO_OUTPUT_TEMPLATE, EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE, parseYtDlpPlaybackInfo, mapPlaybackCaptions, mapDownloadSubtitleLanguages, getOriginalAudioLanguage, mapYtDlpPlaybackInfo, getExternalStreamRequests, toReusableStreamRequests } from '../../ytDlpMetadata'
import { appFetch } from './appFetch'
import { isYouTubeSubtitleUrl } from '../../youtubeSubtitle'
import { buildYtDlpSearchArguments, normalizeYtDlpSearchResults, completeYtDlpSearchPlaylists } from '../../ytDlpSearch'
import { isLiteBuild } from './ytDlpCapabilities'
import { usesYtDlpCookiesFor } from '../../ytDlpCookieUses'
import { getNotificationThumbnailUrl, removeDownloadNotifications } from './notificationHistory'
import { registerPluginOnce } from './capacitorPlugins'
import { isKickUrl } from '../../kickUrls'
import { isVideoId } from '../../sharedUtils'
import { isYtDlpMediaUrl } from '../../ytDlpMediaUrl'
import { getDownloadHistoryId, holdMedia } from './watchedDownloads'
import { UNFINISHED_DOWNLOAD_STATUSES } from './downloadStatuses'

const native = process.env.IS_CAPACITOR ? registerPluginOnce('YtDlp') : null

function configuration() {
  const rules = {}
  let templates = []
  try {
    const parsed = JSON.parse(store.getters.getYtDlpDownloadTemplates || '[]')
    if (Array.isArray(parsed)) templates = parsed.filter(template => template && typeof template === 'object')
  } catch (error) { console.warn('Invalid download templates', error) }
  for (const [channelId, rawRule] of Object.entries(parseAutomaticDownloadRules(store.getters.getYtDlpAutomaticDownloadRules))) {
    if (!rawRule || typeof rawRule !== 'object') continue
    const rule = normalizeAutomaticDownloadRule(rawRule)
    const options = getDownloadTemplateOptions(rule.template, templates)
    if (options === null || !/^UC[\w-]{22}$/.test(channelId)) continue
    const payload = {
      ...options,
      ...rule,
      videoId: '___________',
      channelId,
      automatic: true,
      titleIncludes: rule.titleIncludes.split(',').map(term => term.trim()).filter(Boolean),
      titleExcludes: rule.titleExcludes.split(',').map(term => term.trim()).filter(Boolean)
    }
    try {
      rules[channelId] = { rule, payload, args: buildYtDlpDownloadArguments(payload, store.getters.getYtDlpDownloadCustomArgs).args }
    } catch (error) { console.warn('Invalid automatic download options', error) }
  }
  const conditions = store.getters.getYtDlpAutomaticDownloadConditions
  const automaticDownloadConditions = Array.isArray(conditions) ? conditions : []
  return {
    rules,
    useCookies: usesYtDlpCookiesFor(store.getters.getYtDlpCookieUses, 'downloads') && store.getters.getYtDlpPlaybackAuthMode === 'file',
    cookies: store.getters.getYtDlpPlaybackAuthMode === 'file' ? store.getters.getYtDlpPlaybackCookiesPath : '',
    concurrency: store.getters.getYtDlpMaxConcurrentDownloads,
    bandwidth: store.getters.getYtDlpDownloadBandwidthLimit,
    folder: store.getters.getYtDlpDownloadFolderPath,
    channel: store.getters.getYtDlpChannel,
    // Read when a download starts, as the post-processor's fallback sends caption text to YouTube
    translateCaptions: store.getters.getTranslationService !== 'device',
    enabled: store.getters.getEnableDownloads,
    requireUnmetered: store.getters.getYtDlpDownloadOnlyOnUnmeteredNetworks,
    automaticRequireUnmetered: automaticDownloadConditions.includes('unmetered'),
    automaticRequireCharging: automaticDownloadConditions.includes('charging'),
    ...(process.env.IS_ANDROID ? { notifications: downloadNotifications() } : {}),
  }
}

/** What Android needs to announce finished downloads without the app, see UploadNotifications.java */
function downloadNotifications() {
  const { t } = i18n.global
  return {
    mode: store.getters.getNotificationMode,
    thumbnailUrl: getNotificationThumbnailUrl('{id}') ?? '',
    completedTitle: t('Downloads.Download Complete'),
    completedAutomaticTitle: t('Downloads.Automatic Download Complete'),
    failedTitle: t('Downloads.Download Failed'),
    failedAutomaticTitle: t('Downloads.Automatic Download Failed'),
  }
}

async function extract(args, useAuthentication = false, externalMedia = false, parse = JSON.parse, detectTimeoutWarnings = false, timeoutMs) {
  const cookies = useAuthentication && store.getters.getYtDlpPlaybackAuthMode === 'file'
    ? store.getters.getYtDlpPlaybackCookiesPath
    : ''
  if (useAuthentication && !cookies) throw new Error('yt-dlp playback authentication is not configured')
  const { stdout, stderr, incomplete, streamCookies } = await native.extract({ args, cookies, externalMedia, detectTimeoutWarnings, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
  const info = detectTimeoutWarnings ? parse(stdout, stderr ?? '') : parse(stdout)
  if (detectTimeoutWarnings) info.incomplete = incomplete === true
  // Whether the native registry got cookies for the streams of external media, which stay in memory
  if (externalMedia) info.streamCookies = streamCookies !== false
  return info
}

function listen(event, callback) {
  if (!native) return () => {}
  const handle = native.addListener(event, callback)
  return () => { handle.then(listener => listener.remove()) }
}

function hasDownloadEnded(id) {
  const download = store.getters.getYtDlpDownloads[id]
  return download !== undefined && !UNFINISHED_DOWNLOAD_STATUSES.has(download.status)
}

/**
 * A canceled download shows as canceled at once, but Android and iOS refuse to retry or clear it until its run
 * has stopped, which can take a moment. Repeats an action for a while as long as it was refused.
 * @template T
 * @param {() => Promise<T>} action
 * @param {(result: T) => boolean} isRefused
 */
async function onceStopped(action, isRefused) {
  const deadline = Date.now() + 30_000
  let result = await action()
  while (isRefused(result)) {
    await new Promise(resolve => setTimeout(resolve, 250))
    // The download can have been cleared or retried meanwhile, or the app suspended
    if (!isRefused(result) || Date.now() >= deadline) break
    result = await action()
  }
  return result
}

/** The lookup of creator avatars, which loads the modules of the platforms it asks */
function loadCreatorAvatarLookup() {
  return import('../../main/ytDlpCreatorAvatar')
}

/** The lookup for YouTube media, whose creators other platforms don't know */
const NO_CREATOR_LOOKUP = { completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null }

const capacitor = {
  isBundledIosRuntime: !!process.env.IS_IOS,
  ytDlpRegisterTwitchVod: urls => native.registerTwitchVod({ urls }),
  ytDlpRegisterStreamRequests: requests => native.registerStreamRequests({ requests }),
  ytDlpUnregisterTwitchVod: id => native.unregisterTwitchVod({ id }),
  /**
   * @param {object} payload
   * @param {number} [retryDownloadId]
   * @param {{ askNotificationPermission?: boolean }} [options] Downloads started out of
   *   view, such as from the system share menu, cannot ask for the permission.
   */
  async ytDlpDownload(payload, retryDownloadId, { askNotificationPermission = true } = {}) {
    try {
      if (!store.getters.getEnableDownloads) return { error: 'downloads-disabled' }
      if (!payload.automatic && !process.env.IS_IOS && askNotificationPermission) {
        const permission = await LocalNotifications.checkPermissions()
        if (permission.display === 'prompt' || permission.display === 'prompt-with-rationale') await LocalNotifications.requestPermissions()
      }
      return await onceStopped(() => {
        const customArgs = store.getters.getYtDlpDownloadCustomArgs
        const { args } = buildYtDlpDownloadArguments(payload, customArgs)
        return native.download({
          payload: withGlobalSectionsFlag(payload, customArgs),
          args,
          // The queue allows at most 10 concurrent downloads
          partLimit: Math.min(10, playlistDownloadPartLimit(payload, args)),
          retryDownloadId,
          configuration: configuration()
        })
      }, result => result.error === 'download-active' && hasDownloadEnded(retryDownloadId))
    } catch (error) {
      return { error: error.message }
    }
  },
  ytDlpCancelDownload: id => native.control({ id, action: 'cancel' }).then(result => result.ok),
  ytDlpControlDownload: (id, action, value) => native.control({ id, action, value }).then(result => result.ok),
  ytDlpQueueAction: action => native.queue({ action, configuration: configuration() }).then(result => result.ok),
  /** @param {number[]} [ids] The only downloads to list and to check the files of, all by default */
  async ytDlpListDownloads(ids) {
    const { downloads } = await native.list({ ids })
    // Downloads saved by the previous AVFoundation implementation only stored
    // their payload. Rebuild their arguments with the shared parser on resume.
    if (process.env.IS_IOS) {
      const resumeArguments = {}
      const failedResumeArguments = {}
      for (const download of downloads) {
        if (!download.args && download.retryPayload && download.status !== 'completed') {
          try {
            resumeArguments[download.id] = buildYtDlpDownloadArguments(download.retryPayload, store.getters.getYtDlpDownloadCustomArgs).args
          } catch (error) {
            console.warn('Could not restore download arguments', error)
            if (['queued', 'paused'].includes(download.status)) failedResumeArguments[download.id] = error.message
          }
        }
      }
      if (Object.keys(resumeArguments).length > 0 || Object.keys(failedResumeArguments).length > 0) {
        await native.configure({ configuration: configuration(), resumeArguments, failedResumeArguments })
        return (await native.list({ ids })).downloads
      }
    }
    return downloads
  },
  ytDlpClearDownloads: async ids => {
    await onceStopped(() => native.clear({ ids }), () => {
      // One that was retried meanwhile stays
      ids = ids.filter(hasDownloadEnded)
      return ids.length > 0
    })
    return ids.length === 0
  },
  // Of canceled, failed and removed downloads; failed ones start over when retried.
  ytDlpDeletePartialFiles: () => native.deletePartialFiles().then(result => result.ok),
  // null when this app session has not run the download
  ytDlpGetDownloadLog: id => native.log({ id }).then(result => Array.isArray(result.lines) ? result.lines : null),
  ytDlpOpenDownload: id => native.open({ id }).then(result => result.ok),
  ytDlpShareDownload: id => native.share({ id }).then(result => result.ok),
  // iOS plays downloads in its own player instead of the watch page. That
  // player can't hold the media, so it doesn't open a file that the cleanup of
  // watched downloads is removing, and the cleanup waits until it opened it.
  async ytDlpPlayDownload(id, path) {
    const download = store.getters.getYtDlpDownloads[id]
    const historyId = download ? getDownloadHistoryId(download) : null
    const hold = historyId === null ? null : holdMedia(historyId)
    try {
      await hold?.ready
      if (hold?.blocked) return false
      const result = await native.play({ id, path })
      if (result.ok) removeDownloadNotifications([id])
      return result.ok
    } finally {
      hold?.release()
    }
  },
  ytDlpRemoveDownloads: ids => native.remove({ ids }).then(result => result.ids),
  // null when the user picked none
  async chooseLocalTwitchVodFile(kind) {
    const { token, name, url } = await native.chooseLocalTwitchVodFile({ kind })
    // Android names a file by its content URI, which its WebView loads through Capacitor
    return token ? { token, name, url: url ?? Capacitor.convertFileSrc(token) } : null
  },
  addLocalTwitchVod: vod => native.addLocalTwitchVod(vod),
  // null when the user picked none
  async chooseImportedDownloadsFolder(request) {
    const { name, files } = await native.chooseImportedDownloadsFolder(request)
    return files ? { name, files } : null
  },
  importDownloads: (downloads, replacedIds) => native.importDownloads({ downloads, replacedIds }),
  // Only iOS limits the access to them, see downloadFiles.js
  openDownloadFiles: (id, path) => native.openFiles({ id, path }),
  closeDownloadFiles: token => native.closeFiles({ token }),
  async ytDlpChooseCookies() {
    const { path } = await native.chooseCookies()
    if (path) await store.dispatch('updateYtDlpPlaybackCookiesPath', path)
    return path
  },
  ytDlpCreateSession: labels => native.createSession(labels).then(result => result.path),
  ytDlpGetInfo: () => native.info(),
  ytDlpCheckBinaryUpdate: binary => native.checkUpdate({ binary, channel: store.getters.getYtDlpChannel }),
  ytDlpDownloadBinary: binary => native.update({ binary, channel: store.getters.getYtDlpChannel }),
  addYtDlpBinaryDownloadProgressListener: callback => listen('binaryProgress', callback),
  addYtDlpBinaryUpdatedListener: callback => listen('binaryUpdated', callback),
  async ytDlpSearch(query, params = '', page = 1) {
    try {
      // The native runtime ignores config files and validates each argument;
      // its allowlist accepts the fixed HTTPS target without a -- separator.
      const args = buildYtDlpSearchArguments(query, params, page)
        .filter(arg => arg !== '--ignore-config' && arg !== '--')
      const response = normalizeYtDlpSearchResults(await extract(args, true), page)
      const metadataDeadline = Date.now() + 10_000
      response.results = await completeYtDlpSearchPlaylists(response.results, async (playlistId, signal) => {
        const playlistArgs = args.slice(0, -1)
        playlistArgs[playlistArgs.indexOf('--playlist-start') + 1] = '1'
        playlistArgs[playlistArgs.indexOf('--playlist-end') + 1] = '1'
        playlistArgs.push(`https://www.youtube.com/playlist?list=${playlistId}`)
        // Include native queue time and interrupt the process at the remaining
        // metadata deadline, as well as bounding the renderer's wait.
        let onAbort
        const aborted = new Promise((_resolve, reject) => {
          onAbort = () => reject(signal.reason)
        })
        signal.addEventListener('abort', onAbort, { once: true })
        try {
          return await Promise.race([extract(playlistArgs, true, false, JSON.parse, false, Math.max(1, metadataDeadline - Date.now())), aborted])
        } finally {
          signal.removeEventListener('abort', onAbort)
        }
      })
      return response
    } catch {
      return { error: 'Unable to search with configured cookies' }
    }
  },
  async ytDlpGetSubtitle(url) {
    if (!isYouTubeSubtitleUrl(url) || store.getters.getYtDlpPlaybackAuthMode !== 'file' ||
      !store.getters.getYtDlpPlaybackCookiesPath) return null
    try {
      const result = await native.subtitle({ url, cookies: store.getters.getYtDlpPlaybackCookiesPath })
      if (typeof result.text !== 'string') throw new Error('Invalid subtitle response')
      return result.text
    } catch {
      return { error: 'Unable to load subtitle with configured cookies' }
    }
  },
  async ytDlpGetHistoryMetadata(videoId) {
    if (!isVideoId(videoId)) return null
    try {
      return await extract([...historyRepairYtDlpArguments(), `https://www.youtube.com/watch?v=${videoId}`], true)
    } catch (error) {
      return historyRepairYtDlpError(error.message)
    }
  },
  async ytDlpGetPlaybackInfo(videoId, useAuthentication = false, includeSubtitles = true, liveFromStart = false, preferHls = false, forDownload = false) {
    const isYouTubeVideo = isVideoId(videoId)
    if (!isYouTubeVideo && !isYtDlpMediaUrl(videoId)) return null
    let rateLimitFallback = false
    try {
      const extractWithClients = (clientArguments) => {
        const args = ['--no-playlist', '--no-progress', '--socket-timeout', '15', '--ignore-no-formats-error', '--format', isYouTubeVideo ? 'sb0/sb1/sb2/sb3' : EXTERNAL_PLAYBACK_FORMAT_SELECTOR, '--print', isYouTubeVideo ? PLAYBACK_INFO_OUTPUT_TEMPLATE : EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE]
        if (includeSubtitles) args.push(...playbackSubtitleArguments(isYouTubeVideo, forDownload))
        if (isYouTubeVideo && liveFromStart) args.push('--live-from-start')
        args.push(...clientArguments, isYouTubeVideo ? `https://www.youtube.com/watch?v=${videoId}` : ytDlpMediaInput(videoId))
        return extract(args, useAuthentication, !isYouTubeVideo, (stdout, stderr) => ({ ...parseYtDlpPlaybackInfo(stdout, stderr), stderr }), true)
      }
      // Extractions keep yt-dlp's warnings in `stderr`, and the native plugins
      // fail with its error output as the message.
      const isRateLimited = result => isYouTubeVideo && (typeof result?.stderr === 'string'
        ? isRateLimitedExtraction(result.stderr, result.formats)
        : isRateLimitedExtraction(String(result?.message ?? ''), null))
      const extractPlaybackInfo = () => extractWithRateLimitFallback(extractWithClients, isYouTubeVideo ? playbackClientArguments(useAuthentication, preferHls) : [], isRateLimited)
      const [extraction, binaries] = await Promise.all([extractPlaybackInfo(), native.info()])
      let info = extraction.result
      rateLimitFallback = extraction.rateLimitFallback
      if (!isYouTubeVideo && !forDownload) info = await addBilibiliStreamMirrors(info, appFetch)
      const playbackCaptions = mapPlaybackCaptions(info.requested_subtitles, info.subtitles, !isYouTubeVideo, isYouTubeVideo ? getOriginalAudioLanguage(info.formats) : null)
      let formats = Array.isArray(info.formats) ? info.formats : []
      let mediaRequests
      // Downloads don't play the streams
      if (process.env.IS_IOS && !forDownload) {
        // WebKit cannot fetch yt-dlp's media URLs through CORS, including
        // YouTube's googlevideo streams. Use the native scheme for HTTP media.
        // Kick only has HLS, which allows WebKit's origin, except for the main
        // playlists that isIOSNativeMediaUrl covers.
        const playsHls = !isYouTubeVideo && isKickUrl(videoId)
        if (!isYouTubeVideo) formats = formats.filter(format => format.url && (format.protocol === 'https' || (playsHls && format.protocol === 'm3u8_native')))
        const httpFormats = formats.filter(format => format.protocol === 'https' && format.url)
        // Register the mapped captions, which can rebuild YouTube translation URLs,
        // with the headers of the subtitle yt-dlp requested for the same URL
        const requestedSubtitles = new Map(Object.values(info.requested_subtitles ?? {})
          .filter(subtitle => subtitle?.url?.startsWith('https://'))
          .map(subtitle => [new URL(subtitle.url).toString(), subtitle]))
        const subtitles = [...playbackCaptions.captions, ...playbackCaptions.captionTranslations]
          .filter(caption => caption.url.startsWith('https://'))
          .map(caption => requestedSubtitles.get(caption.url) ?? { url: caption.url })
        // Cached sources register these again, see registerCachedSourceMedia. Leave out cookies,
        // which the native side ignores and the disk cache must not store.
        const mirrors = httpFormats.filter(format => format.mirror_url).map(format => ({ ...format, url: format.mirror_url }))
        mediaRequests = [...httpFormats, ...mirrors, ...subtitles].map(({ url, http_headers: headers }) => ({
          url,
          http_headers: Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'cookie'))
        }))
        const { urls } = await native.registerMedia({ formats: mediaRequests })
        const registeredUrls = new Map(mediaRequests.map((entry, index) => [new URL(entry.url).toString(), urls[index]]))
        formats = formats.map(format => format.protocol === 'https' && format.url
          ? {
              ...format,
              url: registeredUrls.get(new URL(format.url).toString()) ?? format.url,
              mirror_url: format.mirror_url && registeredUrls.get(new URL(format.mirror_url).toString())
            }
          : format)
        for (const caption of [...playbackCaptions.captions, ...playbackCaptions.captionTranslations]) {
          caption.url = registeredUrls.get(caption.url) ?? caption.url
        }
        if (!isYouTubeVideo && !playsHls) {
          // External HLS segments may reject WebKit CORS requests, and this
          // native proxy only covers registered progressive formats.
          info.manifest_url = null
          info.storyboard = null
        }
      }
      // iOS registers the streams of other sites for the session, under URLs of its own
      const streamRequests = isYouTubeVideo || process.env.IS_IOS || info.streamCookies
        ? null
        : toReusableStreamRequests(getExternalStreamRequests(info))
      if (!process.env.IS_IOS && !isYouTubeVideo && !forDownload && formats.some(format => format.mirror_url)) {
        // The native side registered the URLs that yt-dlp printed, which the mirrors aren't among
        await native.registerStreamRequests({ requests: toReusableStreamRequests(getExternalStreamRequests({ formats })) })
      }
      // Like on desktop, creators of other sites get their profile link and
      // avatar, which load the modules of the platforms that look them up.
      // YouTube's metadata links its channels already.
      const { completeYtDlpCreator, getCreatorUrl, resolveYtDlpCreatorAvatarUrl } = isYouTubeVideo || forDownload ? NO_CREATOR_LOOKUP : await loadCreatorAvatarLookup()
      info = await completeYtDlpCreator(info, appFetch)
      const creatorAvatarUrl = await resolveYtDlpCreatorAvatarUrl(info, appFetch, { skipPlatforms: true })
      return {
        version: binaries.ytDlp.version,
        rateLimitFallback,
        ...mapYtDlpPlaybackInfo(info, formats, { creatorUrl: getCreatorUrl(info), creatorAvatarUrl }),
        ...playbackCaptions,
        subtitleLanguages: includeSubtitles ? mapDownloadSubtitleLanguages(info.requested_subtitles, info.subtitles, isYouTubeVideo) : null,
        streamRequests,
        mediaRequests,
      }
    } catch (error) {
      return { error: error.message, ...(rateLimitFallback || error.rateLimitFallback ? { rateLimitFallback: true } : {}) }
    }
  },
  async ytDlpGetRecommendations(currentVideoId) {
    try {
      const info = await extract(['--flat-playlist', '--playlist-end', '30', '--dump-single-json', 'https://www.youtube.com/feed/recommended'], true)
      return (info.entries ?? []).filter(entry => isVideoId(entry.id) && entry.id !== currentVideoId).map(entry => ({
        type: 'video',
        videoId: entry.id,
        title: entry.title || entry.id,
        author: entry.channel || entry.uploader || '',
        authorId: entry.channel_id || null,
        viewCount: entry.view_count ?? null,
        lengthSeconds: entry.duration ?? '',
        liveNow: entry.live_status === 'is_live',
        isUpcoming: entry.live_status === 'is_upcoming',
      }))
    } catch (error) { return { error: error.message } }
  },
  ytDlpPlaybackCacheGet: (videoId, cacheKey) => native.cache({ action: 'get', videoId, cacheKey }).then(result => result.entry ?? null),
  ytDlpPlaybackCacheSet: (videoId, cacheKey, expiryTime, source) => native.cache({ action: 'set', videoId, cacheKey, expiryTime, source, maxEntryBytes: normalizeYtDlpPlaybackCacheMaxEntrySize(store.getters.getYtDlpPlaybackCacheMaxEntrySize) * 1024 * 1024 }),
  ytDlpPlaybackCacheUsableUntil: (videoIds, cacheKey, requireSubtitles) => native.cache({ action: 'usableUntil', videoIds, cacheKey, requireSubtitles }).then(result => result.usableUntil ?? null),
  ytDlpPlaybackCacheDelete: videoId => native.cache({ action: 'delete', videoId }),
  ytDlpPlaybackCacheClear: () => native.cache({ action: 'clear' }),
}

/**
 * Loads a Rumble page natively, with its own cookies. Android uses the Chrome
 * transport of its Rumble HTTP helper, as Rumble rejects its HTTP client.
 * @param {string} url
 * @returns {Promise<{ status: number, text: string, challenge: boolean }>}
 */
export function fetchMobileRumblePage(url) {
  return native.fetchRumblePage({ url })
}

/**
 * Shows a Rumble page in a native browser where the user can pass Cloudflare's
 * check. Settles once they passed it or closed the browser.
 * @param {string} url
 * @returns {Promise<void>}
 */
export async function passMobileRumbleChallenge(url) {
  await native.passRumbleChallenge({ url })
}

/**
 * Serves HTTPS media from the app's native media scheme on iOS, with the
 * given request headers, for media elements that cannot load it directly.
 * @param {{ url: string, http_headers?: Record<string, string> }[]} formats
 * @returns {Promise<string[]>} the local URL of each format
 */
export async function registerIOSMedia(formats) {
  return (await native.registerMedia({ formats })).urls
}

export function initializeCapacitorYtDlp() {
  if (!native || isLiteBuild) return () => {}
  return store.watch(() => JSON.stringify(configuration()), value => {
    native.configure({ configuration: JSON.parse(value) }).catch(error => console.error('Could not configure mobile downloads', error))
  }, { immediate: true })
}

export const ytDlp = process.env.IS_CAPACITOR ? capacitor : window.ftElectron
