import store from '../store/index'
import i18n from '../i18n/index'
import { extractSharedMediaLink, extractSharedYoutubeLink } from './sharedYoutubeLink'
import { playlistTakesVideo, savedVideoRoute } from './externalMediaHistory'
import { loadSharedMediaEntry } from './sharedMediaEntry'
import { loadVideoMetadata } from './videoMetadata'
import { claimDownloadStart, downloadStartedMessage, downloadWithTemplate, findActiveDownload } from './templateDownloads'
import { downloadStartFailedMessage } from './downloadErrors'
import { getDownloadTemplateOptions, parseCustomDownloadTemplates } from './downloadTemplates'
import { supportsYtDlp } from './ytDlpCapabilities'
import { getSharePlaylistId } from './sharePlaylist'
import { isAndroidBackgroundRenderer } from './androidBackgroundSync'
import { ytDlp } from './ytDlp'
import { isVideoId } from '../../sharedUtils'

/**
 * What the entries of the system share menu do with a shared video, besides
 * opening it in the app.
 * @typedef {'favorites' | 'playlist' | 'queue' | 'download'} ShareAction
 */

/** @type {ReadonlySet<string>} */
export const SHARE_ACTIONS = new Set(['favorites', 'playlist', 'queue', 'download'])

/**
 * The data scope that a queued action runs in: the one of the profile the app
 * showed when it was queued, or the shared data when that profile is gone or
 * shares its data now. The app starts with the default profile, so it can
 * differ from the active one.
 * @param {string | null | undefined} scope
 * @returns {string | null}
 */
export function shareActionScope(scope) {
  if (!scope) return null
  return store.getters.getProfileList.some(profile => profile._id === scope && profile.separate === true) ? scope : null
}

/**
 * Runs an action of the system share menu on the shared text, without asking
 * anything, as the app may not be visible.
 * @param {ShareAction} action
 * @param {string} text
 * @param {AbortSignal} signal
 * @param {() => boolean} [canWrite] Whether the app still shows the action's
 *   profile. Checked right before it writes, as the user can switch profiles
 *   while the video loads.
 * @returns {Promise<{ ok: boolean, message: string }>} what to tell the user
 * @throws {DOMException} an `AbortError` when aborted or the profile changed,
 *   which leaves the action queued
 */
export async function runShareAction(action, text, signal, canWrite = () => true) {
  const { t, locale } = i18n.global
  const url = extractSharedYoutubeLink(text)
  let info = null
  try {
    info = url ? await store.dispatch('getYoutubeUrlInfo', url) : null
  } catch (error) {
    console.error('Unable to resolve the shared YouTube link', error)
  }
  if (info?.urlType !== 'video' || !isVideoId(info.videoId)) {
    // Like on its page, media from other sites can be saved in playlists and queued.
    const mediaUrl = !url && action !== 'download' && supportsYtDlp
      ? extractSharedMediaLink(text, store.getters.getCurrentInvidiousInstanceUrl)
      : null
    if (mediaUrl) return runExternalMediaShareAction(action, mediaUrl, signal, canWrite)
    return { ok: false, message: action !== 'download' && supportsYtDlp ? t('Share.No Media Link') : t('Share.No YouTube Video') }
  }

  if (action === 'download' && (!supportsYtDlp || !store.getters.getEnableDownloads)) {
    return { ok: false, message: t('Downloads.Download Failed') }
  }

  let video
  try {
    video = await loadVideoMetadata(info.videoId, signal)
  } catch (error) {
    signal.throwIfAborted()
    console.error('Unable to load the shared video', error)
    return { ok: false, message: t('Share.Video Information Failed') }
  }

  if (action !== 'download' && !canWrite()) throw new DOMException('The profile changed', 'AbortError')

  if (action === 'queue') {
    store.commit('addVideoToWatchQueue', { video })
    return { ok: true, message: t('Video.Added to Queue') }
  }

  if (action === 'download') {
    return startShareDownload(video, t, locale.value)
  }

  return saveSharedVideo(action, {
    videoId: video.videoId,
    title: video.title,
    author: video.author,
    authorId: video.authorId,
    lengthSeconds: video.lengthSeconds,
    published: video.published,
    ...(video.viewCount != null ? { viewCount: video.viewCount } : {}),
  })
}

/**
 * Saves a shared video, or other media, in Favorites or the share menu's playlist.
 * @param {'favorites' | 'playlist'} action
 * @param {{ videoId: string }} videoData
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
async function saveSharedVideo(action, videoData) {
  const { t } = i18n.global
  const playlist = store.getters.getPlaylist(action === 'favorites' ? 'favorites' : getSharePlaylistId())
  if (!playlist) {
    return { ok: false, message: t('Share.Playlist Not Found') }
  }
  const { playlistName } = playlist
  // Playlists synced with YouTube only take YouTube videos.
  if (!playlistTakesVideo(playlist, videoData.videoId)) {
    return { ok: false, message: t('User Playlists.Only YouTube Videos Can Be Saved In {playlistName}', { playlistName }) }
  }
  const saved = await store.dispatch('addVideo', { _id: playlist._id, videoData })
  return saved
    ? { ok: true, message: t('Video.Video has been saved to {playlistName}', { playlistName }) }
    : { ok: false, message: t('Video.There was a problem saving the video to {playlistName}', { playlistName }) }
}

/**
 * Saves or queues media from another site, which plays on the media page.
 * @param {'favorites' | 'playlist' | 'queue'} action
 * @param {string} url
 * @param {AbortSignal} signal
 * @param {() => boolean} canWrite
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
async function runExternalMediaShareAction(action, url, signal, canWrite) {
  const { t } = i18n.global
  let entry
  try {
    entry = await loadSharedMediaEntry(url, signal)
  } catch (error) {
    signal.throwIfAborted()
    console.error('Unable to load the shared media', error)
    return { ok: false, message: t('Share.Video Information Failed') }
  }
  // The entry can come from the feeds or the history after the action was interrupted.
  signal.throwIfAborted()
  // Live streams play from their channel's address, so playlists don't take them.
  if (entry === null) return { ok: false, message: t('Share.No Media Link') }
  if (!canWrite()) throw new DOMException('The profile changed', 'AbortError')

  if (action === 'queue') {
    store.commit('addVideoToWatchQueue', { video: { ...entry, route: savedVideoRoute(entry.videoId) } })
    return { ok: true, message: t('Video.Added to Queue') }
  }
  return saveSharedVideo(action, entry)
}

/**
 * The downloads by ID. The hidden Android renderer neither loads nor follows
 * them, so it reads them from the native queue, which also has the ones that
 * earlier shares started.
 * @returns {Promise<Record<string, object>>}
 */
async function currentDownloads() {
  if (!isAndroidBackgroundRenderer) return store.getters.getYtDlpDownloads
  return Object.fromEntries((await ytDlp.ytDlpListDownloads()).map(download => [download.id, download]))
}

/**
 * Downloads the video with the last used template, as the download prompt
 * would start with it.
 * @param {{ videoId: string, title: string }} video
 * @param {Function} t
 * @param {string} locale
 */
async function startShareDownload(video, t, locale) {
  const target = {
    videoId: video.videoId,
    title: video.title,
    thumbnail: `https://i.ytimg.com/vi/${video.videoId}/mqdefault.jpg`,
  }
  // Also a download that the download menu is starting
  const release = findActiveDownload(await currentDownloads(), target) ? null : claimDownloadStart(target)
  if (release === null) {
    return { ok: false, message: t('Downloads.Already Downloading', { title: video.title }) }
  }
  try {
    return await requestShareDownload(target, video, t, locale)
  } finally {
    release()
  }
}

/**
 * @param {import('./templateDownloads').DownloadTarget} target
 * @param {{ title: string }} video
 * @param {Function} t
 * @param {string} locale
 */
async function requestShareDownload(target, video, t, locale) {
  const lastUsed = store.getters.getYtDlpSelectedTemplate
  const template = getDownloadTemplateOptions(lastUsed, parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates)) === null
    ? 'video:best'
    : lastUsed
  const started = await downloadWithTemplate(template, target, locale, { remember: false, askNotificationPermission: false })
  const result = started?.result ?? null
  if (result != null && 'id' in result) {
    return { ok: true, message: downloadStartedMessage(result, video.title, t) }
  }
  // The share menu cannot show the folder picker.
  if (['download-folder-required', 'download-folder-unavailable'].includes(result?.error)) {
    return { ok: false, message: t('Downloads.Folder Required') }
  }
  return {
    ok: false,
    message: downloadStartFailedMessage(result, started?.options.customArgs ?? '', store.getters.getYtDlpDownloadCustomArgs, t),
  }
}
