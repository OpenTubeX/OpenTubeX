import store from '../store/index'
import i18n from '../i18n/index'
import { capacitorHttpFetch } from './api/capacitor-http'
import { chooseAndroidDirectory, saveAndroidFile } from './androidStorage'
import { matchesAutomaticDownloadRule } from './automaticDownloadRules'
import { showToast, showToastOnAllTabs, writeFileWithPicker } from './utils'
import { DEFAULT_THUMBNAIL_FILENAME_PATTERN, parseThumbnailFileName } from './thumbnailFileName'

export const supportsThumbnailSaving = !!(process.env.IS_ELECTRON || process.env.IS_CAPACITOR)
// iOS can only write to a folder by overwriting files of the same name, so it asks every time.
export const supportsThumbnailFolder = !!(process.env.IS_ELECTRON || (process.env.IS_CAPACITOR && !process.env.IS_IOS))

const IMAGE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/png': 'png',
  'image/avif': 'avif',
  'image/gif': 'gif'
}

const ANDROID_RECORD_KEY = 'opentubex-saved-thumbnails'
const MAX_RECORDED_THUMBNAILS = 10_000

// Feed refreshes can overlap, so remember the videos being saved in this session.
const pendingAutomaticVideoIds = new Set()

/**
 * The thumbnails to try in order. A custom thumbnail, such as DeArrow's or a
 * chosen video frame, is saved as shown instead of being replaced.
 * @param {string} videoId
 * @param {string | null} [shownThumbnail]
 * @returns {string[]}
 */
export function getThumbnailCandidates(videoId, shownThumbnail = null) {
  if (shownThumbnail && !/\/vi(?:_webp)?\/[\w-]{11}\/(?:maxres|sd|hq|mq)?default\.(?:jpg|webp)(?:[?#]|$)/.test(shownThumbnail)) {
    return [shownThumbnail]
  }

  const baseUrl = store.getters.getBackendPreference === 'invidious'
    ? store.getters.getCurrentInvidiousInstanceUrl
    : 'https://i.ytimg.com'
  return ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'].map(name => `${baseUrl}/vi/${videoId}/${name}.jpg`)
}

/**
 * The configured Invidious instance may use plain HTTP and require credentials,
 * which only its own URLs receive.
 * @param {string} url
 * @returns {{ allowHttp?: boolean, headers?: Record<string, string> }}
 */
function instanceRequestOptions(url) {
  const instanceUrl = store.getters.getCurrentInvidiousInstanceUrl
  try {
    if (!instanceUrl || new URL(url).origin !== new URL(instanceUrl).origin) return {}
  } catch {
    return {}
  }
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
    const placeholder = bitmap.width === 120 && bitmap.height === 90
    bitmap.close()
    return placeholder
  } catch {
    // Formats the browser cannot decode are saved as they are.
    return false
  }
}

/**
 * @param {string[]} urls
 * @returns {Promise<{ blob: Blob, mimeType: string, extension: string }>}
 */
async function fetchThumbnail(urls) {
  let lastError = new Error('No thumbnail')
  for (const [index, url] of urls.entries()) {
    try {
      // The native client avoids the WebView's CORS checks; images need its binary response type.
      const response = process.env.IS_CAPACITOR
        ? await capacitorHttpFetch(url, { responseType: 'arraybuffer', ...instanceRequestOptions(url) })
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
      const extension = IMAGE_EXTENSIONS[mimeType] ?? new URL(url).pathname.match(/\.(\w{3,4})$/)?.[1] ?? 'jpg'
      return { blob, mimeType, extension }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function readAndroidRecord() {
  try {
    const record = JSON.parse(localStorage.getItem(ANDROID_RECORD_KEY) ?? '{}')
    return record !== null && typeof record === 'object' && !Array.isArray(record) ? record : {}
  } catch {
    return {}
  }
}

/**
 * @param {string} videoId
 */
function recordAndroidThumbnail(videoId) {
  const record = readAndroidRecord()
  delete record[videoId]
  record[videoId] = Date.now()
  const videoIds = Object.keys(record)
  for (const oldVideoId of videoIds.slice(0, Math.max(0, videoIds.length - MAX_RECORDED_THUMBNAILS))) {
    delete record[oldVideoId]
  }
  localStorage.setItem(ANDROID_RECORD_KEY, JSON.stringify(record))
}

/**
 * @param {string} videoId
 * @returns {Promise<boolean>}
 */
async function hasSavedThumbnail(videoId) {
  if (process.env.IS_ELECTRON) return window.ftElectron.hasSavedThumbnail(videoId)
  return Object.hasOwn(readAndroidRecord(), videoId)
}

/**
 * @param {{ videoId: string, title?: string, channelName?: string, published?: number }} video
 * @param {string | null} shownThumbnail
 * @param {boolean} automatic Saves only into the chosen folder, without asking for one.
 * @returns {Promise<{ saved: boolean, path?: string }>}
 */
async function saveThumbnail(video, shownThumbnail, automatic) {
  const published = Number(video.published)
  const fileName = parseThumbnailFileName(store.getters.getThumbnailFilenamePattern || DEFAULT_THUMBNAIL_FILENAME_PATTERN, {
    // The upload date when it is known, otherwise the time it was saved
    date: new Date(Number.isFinite(published) && published > 0 && published <= Date.now() ? published : Date.now()),
    videoId: video.videoId,
    title: video.title,
    channelName: video.channelName
  }, i18n.global.t)

  let folder = store.getters.getThumbnailFolderPath
  if (process.env.IS_CAPACITOR && supportsThumbnailFolder && !folder) {
    if (automatic) return { saved: false }
    folder = await chooseAndroidDirectory()
    if (!folder) return { saved: false }
    await store.dispatch('updateThumbnailFolderPath', folder)
  }

  const { blob, mimeType, extension } = await fetchThumbnail(getThumbnailCandidates(video.videoId, shownThumbnail))
  const fileNameWithExtension = `${fileName}.${extension}`

  if (process.env.IS_ELECTRON) {
    const result = await window.ftElectron.saveThumbnail(video.videoId, fileNameWithExtension, await blob.arrayBuffer(), automatic)
    return { saved: typeof result?.path === 'string', path: result?.path }
  }

  if (supportsThumbnailFolder) {
    // Android adds a number to the name of an existing file instead of replacing it.
    const saved = await saveAndroidFile(fileNameWithExtension, blob, mimeType, folder)
    if (saved) recordAndroidThumbnail(video.videoId)
    return { saved }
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
 * @param {{ videoId: string, title?: string, channelName?: string, published?: number }} video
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
 * Each video is saved once, so later refreshes and restarts skip it.
 * @param {{ id: string, name?: string }} channel
 * @param {object[]} videos
 * @param {'videos' | 'shorts' | 'live'} source
 * @param {object} rule
 */
export async function saveAutomaticThumbnails(channel, videos, source, rule) {
  if (!rule.saveThumbnail || !automaticThumbnailSavingEnabled()) return

  for (const video of videos) {
    if (!matchesAutomaticDownloadRule(video, source, rule, Date.now(), { includeUpcoming: true, requireKnownDuration: true }) || pendingAutomaticVideoIds.has(video.videoId)) {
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
      console.error(`Failed to save the thumbnail of ${video.videoId}`, error)
      showToastOnAllTabs(i18n.global.t('Automatic Thumbnail Save Failed', { title: video.title || video.videoId }), 5000, ['fas', 'circle-exclamation'])
    }
  }
}
