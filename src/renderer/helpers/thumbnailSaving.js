import store from '../store/index'
import i18n from '../i18n/index'
import { capacitorHttpFetch } from './api/capacitor-http'
import { hasSavedAndroidThumbnail, saveAndroidThumbnail } from './androidStorage'
import { folders } from '../platform/folders'
import { getAutomaticThumbnailRule, matchesAutomaticThumbnailRule } from './automaticDownloadRules'
import { getExternalMediaFileNameId, getExternalMediaHistoryId, isExternalMediaHistoryId } from './externalMediaHistory'
import { showToast, showToastOnAllTabs, writeFileWithPicker } from './utils'
import {
  DEFAULT_THUMBNAIL_FILENAME_PATTERN,
  getThumbnailExtension,
  getThumbnailFileDate,
  getThumbnailUrls,
  MISSING_THUMBNAIL_SIZE,
  parseThumbnailFileName
} from './thumbnailFileName'

export const supportsThumbnailSaving = !!process.env.IS_NATIVE
// iOS can only write to a folder by overwriting files of the same name, so it asks every time.
export const supportsThumbnailFolder = !!(process.env.IS_ELECTRON || process.env.IS_ANDROID)

// Feed refreshes can overlap, so remember the videos being saved in this session.
const pendingAutomaticVideoIds = new Set()

/**
 * The thumbnails to try in order. A custom thumbnail, such as DeArrow's or a
 * chosen video frame, and one of media from another site is saved as shown
 * instead of being replaced.
 * @param {string} videoId
 * @param {string | null} [shownThumbnail]
 * @returns {string[]}
 */
function getThumbnailCandidates(videoId, shownThumbnail = null) {
  if (shownThumbnail && (isExternalMediaHistoryId(videoId) || !/\/vi(?:_webp)?\/[\w-]{11}\/(?:maxres|sd|hq|mq)?default\.(?:jpg|webp)(?:[?#]|$)/.test(shownThumbnail))) {
    return [shownThumbnail]
  }

  return getThumbnailUrls(getThumbnailBaseUrl(), videoId)
}

/**
 * Where thumbnails are loaded from, also by closed-app refreshes.
 * @returns {string}
 */
export function getThumbnailBaseUrl() {
  return store.getters.getBackendPreference === 'invidious'
    ? store.getters.getCurrentInvidiousInstanceUrl
    : 'https://i.ytimg.com'
}

/**
 * The configured Invidious instance may use plain HTTP and require credentials,
 * which only its own URLs receive.
 * @param {string} url
 * @returns {{ allowHttp?: boolean, headers?: Record<string, string> }}
 */
function instanceRequestOptions(url) {
  const instanceUrl = store.getters.getCurrentInvidiousInstanceUrl
  const origin = URL.parse(url)?.origin
  if (!instanceUrl || !origin || origin !== URL.parse(instanceUrl)?.origin) return {}
  const authorization = store.getters.getApiServerAuthorization
  return { allowHttp: true, ...(authorization ? { headers: { Authorization: authorization } } : {}) }
}

/**
 * @param {Blob} blob
 * @returns {Promise<boolean>}
 */
async function isMissingSizePlaceholder(blob) {
  try {
    const bitmap = await createImageBitmap(blob)
    const placeholder = bitmap.width === MISSING_THUMBNAIL_SIZE.width && bitmap.height === MISSING_THUMBNAIL_SIZE.height
    bitmap.close()
    return placeholder
  } catch {
    // Formats the browser cannot decode are saved as they are.
    return false
  }
}

/**
 * @param {string[]} urls
 * @param {boolean} external Whether another site chose the address, which must not receive the instance's credentials.
 * @returns {Promise<{ blob: Blob, mimeType: string, extension: string }>}
 */
async function fetchThumbnail(urls, external) {
  let lastError = new Error('No thumbnail')
  for (const [index, url] of urls.entries()) {
    try {
      // The native client avoids the WebView's CORS checks; images need its binary response type.
      const response = process.env.IS_CAPACITOR
        ? await capacitorHttpFetch(url, { responseType: 'arraybuffer', ...external ? {} : instanceRequestOptions(url) })
        : await fetch(url)
      const mimeType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? ''
      if (!response.ok || !mimeType.startsWith('image/')) {
        lastError = new Error(`HTTP ${response.status}`)
        continue
      }

      const blob = await response.blob()
      // YouTube answers a missing size with a 120x90 placeholder, so try the next size.
      if (index < urls.length - 1 && await isMissingSizePlaceholder(blob)) {
        lastError = new Error('Missing thumbnail size')
        continue
      }
      return { blob, mimeType, extension: getThumbnailExtension(mimeType, url) }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

/**
 * @param {string} videoId
 * @returns {Promise<boolean>}
 */
async function hasSavedThumbnail(videoId) {
  if (process.env.IS_ELECTRON) return window.ftElectron.hasSavedThumbnail(videoId)
  return hasSavedAndroidThumbnail(videoId)
}

/**
 * @param {{ videoId: string, title?: string, channelName?: string, published?: number }} video
 * @param {string | null} shownThumbnail
 * @param {boolean} automatic Saves only into the chosen folder, without asking for one.
 * @returns {Promise<{ saved: boolean, path?: string }>}
 */
async function saveThumbnail(video, shownThumbnail, automatic) {
  const external = isExternalMediaHistoryId(video.videoId)
  const fileNameId = external ? getExternalMediaFileNameId(video.videoId) : video.videoId
  const fileName = parseThumbnailFileName(store.getters.getThumbnailFilenamePattern || DEFAULT_THUMBNAIL_FILENAME_PATTERN, {
    date: getThumbnailFileDate(video.published),
    videoId: fileNameId,
    // Untitled feed items have their address as the title, whose query can hold access tokens.
    title: external && getExternalMediaHistoryId(video.title) === video.videoId ? fileNameId : video.title,
    channelName: video.channelName
  }, i18n.global.t)

  let folder = store.getters.getThumbnailFolderPath
  if (process.env.IS_ANDROID && !folder) {
    if (automatic) return { saved: false }
    folder = await folders.choose('thumbnailFolderPath')
    if (!folder) return { saved: false }
  }

  const { blob, mimeType, extension } = await fetchThumbnail(getThumbnailCandidates(video.videoId, shownThumbnail), external)
  const fileNameWithExtension = `${fileName}.${extension}`

  if (process.env.IS_ELECTRON) {
    const result = await window.ftElectron.saveThumbnail(video.videoId, fileNameWithExtension, await blob.arrayBuffer(), automatic)
    return { saved: typeof result?.path === 'string', path: result?.path }
  }

  if (supportsThumbnailFolder) {
    // Android adds a number to the name of an existing file instead of replacing it.
    return { saved: await saveAndroidThumbnail(video.videoId, fileNameWithExtension, blob, mimeType, folder, automatic) }
  }

  return {
    saved: await writeFileWithPicker(fileNameWithExtension, blob, extension.toUpperCase(), mimeType, `.${extension}`, 'video-thumbnails', 'pictures')
  }
}

/**
 * @param {string} videoId
 */
async function showSavedThumbnail(videoId) {
  if (!await window.ftElectron.showSavedThumbnail(videoId)) {
    showToast({ message: i18n.global.t('Thumbnail File Not Found'), icon: ['fas', 'circle-exclamation'] })
  }
}

/**
 * Saves a video's thumbnail after the user asked for it.
 * @param {{ videoId: string, title?: string, channelName?: string, published?: number }} video media from other sites has its history ID
 * @param {string | null} [shownThumbnail] the thumbnail the user sees, when it is not YouTube's own
 */
export async function saveThumbnailManually(video, shownThumbnail = null) {
  const t = i18n.global.t
  try {
    const { saved } = await saveThumbnail(video, shownThumbnail, false)
    if (!saved) return
    showToast({
      message: t('Thumbnail Saved'),
      icon: ['fas', 'file-image'],
      buttons: process.env.IS_ELECTRON
        ? [{ label: t('Downloads.Show in Folder'), icon: ['fas', 'folder-open'], action: () => showSavedThumbnail(video.videoId) }]
        : []
    })
  } catch (error) {
    console.error('Failed to save the thumbnail', error)
    showToast({ message: t('Thumbnail Save Failed', { error: error?.message ?? error }), icon: ['fas', 'circle-exclamation'] })
  }
}

/**
 * Whether automatic rules can save thumbnails here.
 * @returns {boolean}
 */
export function automaticThumbnailSavingEnabled() {
  return supportsThumbnailFolder && store.getters.getEnableThumbnailSaving === true && store.getters.getThumbnailFolderPath !== ''
}

/**
 * Saves the thumbnails of new uploads that a channel's automatic rule asks for.
 * Each video is saved once, here or by a refresh while the app was closed, so
 * later refreshes and restarts skip it.
 * @param {{ id: string, name?: string }} channel
 * @param {object[]} videos
 * @param {'videos' | 'shorts' | 'live'} source
 * @param {object} rule
 */
export async function saveAutomaticThumbnails(channel, videos, source, rule) {
  if (!rule.saveThumbnail || !automaticThumbnailSavingEnabled()) return

  const thumbnailRule = getAutomaticThumbnailRule(rule)
  for (const video of videos) {
    if (!matchesAutomaticThumbnailRule(video, source, thumbnailRule) || pendingAutomaticVideoIds.has(video.videoId)) {
      continue
    }

    pendingAutomaticVideoIds.add(video.videoId)
    try {
      if (await hasSavedThumbnail(video.videoId)) continue
      const { saved } = await saveThumbnail({
        videoId: video.videoId,
        title: video.title,
        channelName: video.author || channel.name,
        published: video.subscriptionFeedPublished ?? video.published
      }, null, true)
      if (!saved) pendingAutomaticVideoIds.delete(video.videoId)
    } catch (error) {
      // A later refresh tries again.
      pendingAutomaticVideoIds.delete(video.videoId)
      console.error('Failed to save the thumbnail of %s', video.videoId, error)
      showToastOnAllTabs(i18n.global.t('Automatic Thumbnail Save Failed', { title: video.title || video.videoId }), 5000, ['fas', 'circle-exclamation'])
    }
  }
}
