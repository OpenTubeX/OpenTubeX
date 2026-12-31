import store from '../store/index'
import { ytDlp } from './ytDlp'
import { DOWNLOADS_NEED_FOLDER, folders } from '../platform/folders'
import { showToast } from './utils'
import { downloadStartFailedMessage } from './downloadErrors'
import { UNFINISHED_DOWNLOAD_STATUSES } from './downloadStatuses'
import { withTimeoutFallback } from '../../sharedUtils.js'
import {
  baseDownloadOptions,
  DEFAULT_DOWNLOAD_TEMPLATES,
  getDownloadTemplateOptions,
  invalidDownloadTimes,
  normalizeDownloadOptions,
  parseCustomDownloadTemplates
} from './downloadTemplates'

const RSS_EPISODE_LOOKUP_MS = 1000

/**
 * @param {string} externalUrl
 * @returns {Promise<{ rssFeedUrl?: string }>}
 */
export function getRssEpisodeDownloadFields(externalUrl) {
  // Only loaded for the media of other sites, which RSS feeds link to
  const lookup = import('./rssFeeds.js')
    .then(rssFeeds => rssFeeds.getRssEpisodeDownloadFields(externalUrl))
    .catch((error) => {
      console.error('Failed to find the feed of an episode', error)
      return {}
    })
  // A download needs the click's user activation, which only lasts a few
  // seconds, so a slow lookup leaves out the feed rather than the download
  return withTimeoutFallback(lookup, RSS_EPISODE_LOOKUP_MS, {})
}

/**
 * The chapters of a podcast episode that only its feed knows.
 * @param {string} externalUrl
 * @param {number | null | undefined} duration
 */
export async function getRssEpisodeChapters(externalUrl, duration) {
  try {
    const rssFeeds = await import('./rssFeeds.js')
    return await rssFeeds.getRssEpisodeChapters(externalUrl, duration)
  } catch (error) {
    console.warn('Could not load the chapters of the episode', error)
    return []
  }
}

/**
 * What to download, described like the download prompt's props.
 * @typedef DownloadTarget
 * @property {string} title
 * @property {string} [thumbnail]
 * @property {string} [videoId]
 * @property {string} [externalUrl]
 * @property {string[]} [videoIds] the videos of a user playlist
 * @property {string} [playlistId] a YouTube playlist's ID
 * @property {string} [playlistKey] identifies the playlist's downloads
 * @property {boolean} [isPlaylist]
 * @property {number} [videoCount]
 */

/**
 * @param {Record<string, object>} downloads
 * @param {DownloadTarget} target
 * @returns {object | undefined} the latest download of the target that hasn't finished
 */
export function findActiveDownload(downloads, target) {
  return Object.values(downloads).filter(download => {
    if (!UNFINISHED_DOWNLOAD_STATUSES.has(download.status)) return false
    if (target.externalUrl) return download.retryPayload?.externalUrl === target.externalUrl
    if (!target.isPlaylist) return download.videoId === target.videoId
    return !!target.playlistKey && download.playlistKey === target.playlistKey
  }).at(-1)
}

/**
 * Whose emote and badge images the saved chat of a Twitch VOD keeps, for
 * watching offline: Twitch's, which the download asks anyway, and those of
 * the services that the chat shows.
 * @returns {{ chatImages: string[] }}
 */
export function getTwitchChatDownloadFields() {
  const { getters } = store
  return {
    chatImages: ['twitch', 'badges',
      ...(getters.getShowBttvChatEmotes ? ['bttv'] : []),
      ...(getters.getShowFfzChatEmotes ? ['ffz'] : []),
      ...(getters.getShow7tvChatEmotes ? ['7tv'] : [])]
  }
}

/** @type {Set<string>} keys of the targets whose template downloads are starting */
const startingTargets = new Set()

/**
 * @param {DownloadTarget} target
 * @returns {string | null} the same identity {@link findActiveDownload} matches on
 */
function targetKey(target) {
  if (target.externalUrl) return `url:${target.externalUrl}`
  if (!target.isPlaylist) return `video:${target.videoId}`
  return target.playlistKey ? `playlist:${target.playlistKey}` : null
}

/**
 * Marks the target's download as starting, unless it already is.
 * @param {DownloadTarget} target
 * @returns {(() => void) | null} ends the mark, or null when it was starting
 */
export function claimDownloadStart(target) {
  const key = targetKey(target)
  if (key === null) return () => {}
  if (startingTargets.has(key)) return null
  startingTargets.add(key)
  return () => startingTargets.delete(key)
}

/** @param {Function} t */
export function openDownloadsButton(t) {
  return {
    label: t('Downloads.Open Downloads'),
    icon: ['fas', 'download'],
    action: () => store.dispatch('showSettingsWindow', 'downloads')
  }
}

/**
 * @param {{ waitingFor?: 'unmetered' | null }} result
 * @param {string} title
 * @param {(key: string, values: Record<string, string>) => string} t
 */
export function downloadStartedMessage(result, title, t) {
  return result.waitingFor === 'unmetered'
    ? t('Downloads.Download Waiting for Unmetered Network', { title })
    : t('Downloads.Download Started', { title })
}

/**
 * Starts a download with a template's options, without the download prompt.
 * @param {string} templateValue
 * @param {DownloadTarget} target
 * @param {{ t: Function, locale: string }} i18n
 */
export async function startTemplateDownload(templateValue, target, { t, locale }) {
  const release = findActiveDownload(store.getters.getYtDlpDownloads, target) ? null : claimDownloadStart(target)
  if (release === null) {
    showToast({
      message: t('Downloads.Already Downloading', { title: target.title }),
      icon: ['fas', 'download'],
      buttons: [openDownloadsButton(t)]
    })
    return
  }

  try {
    await requestTemplateDownload(templateValue, target, { t, locale })
  } finally {
    release()
  }
}

/**
 * @param {string} templateValue
 * @param {DownloadTarget} target
 * @param {{ t: Function, locale: string }} i18n
 */
async function requestTemplateDownload(templateValue, target, { t, locale }) {
  const templateOptions = getDownloadTemplateOptions(templateValue, parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates))
  if (DOWNLOADS_NEED_FOLDER && store.getters.getYtDlpDownloadFolderPath === '' && !templateOptions?.folder) {
    let folder = null
    try {
      folder = await folders.choose('ytDlpDownloadFolderPath')
    } catch (error) {
      showToast({ message: error?.message || t('Settings.Data Settings.Unable to write file'), icon: ['fas', 'circle-exclamation'] })
    }
    if (!folder) return
  }

  const started = await downloadWithTemplate(templateValue, target, locale)
  if (started === null) return
  const { result, options } = started

  if (result != null && 'id' in result) {
    showToast({
      message: downloadStartedMessage(result, target.title, t),
      icon: ['fas', 'download'],
      buttons: [openDownloadsButton(t)]
    })
  } else {
    showToast({ message: downloadStartFailedMessage(result, options.customArgs, store.getters.getYtDlpDownloadCustomArgs, t), icon: ['fas', 'circle-exclamation'] })
  }
}

/**
 * Starts a download with a template's options, without asking or reporting anything.
 * @param {string} templateValue
 * @param {DownloadTarget} target
 * @param {string} locale
 * @param {{ remember?: boolean, askNotificationPermission?: boolean }} [options]
 *   `remember` marks the template as the last used one, as picking it from a menu does.
 * @returns {Promise<{ result: { id: number, waitingFor?: 'unmetered' | null } | { error: string } | null, options: object } | null>}
 *   null when the template no longer exists
 */
export async function downloadWithTemplate(templateValue, target, locale, { remember = true, askNotificationPermission = true } = {}) {
  const templateOptions = getDownloadTemplateOptions(templateValue, parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates))
  if (templateOptions === null) return null
  // The menus mark the last used template, and the download prompt starts from it. Stored before
  // the download starts, so renaming or deleting the template in the meantime still updates it.
  if (remember) store.dispatch('updateYtDlpSelectedTemplate', templateValue)

  const options = normalizeDownloadOptions(templateOptions, baseDownloadOptions(locale))
  if (Object.values(invalidDownloadTimes(options)).includes(true)) return { result: { error: 'invalid-time-range' }, options }
  let result
  try {
    result = await ytDlp.ytDlpDownload({
      ...options,
      videoId: target.videoId ?? '',
      ...(target.externalUrl ? { externalUrl: target.externalUrl, ...getTwitchChatDownloadFields(), ...await getRssEpisodeDownloadFields(target.externalUrl) } : {}),
      videoIds: [...(target.videoIds ?? [])],
      playlistId: target.playlistId ?? '',
      playlistKey: target.playlistKey ?? '',
      isPlaylist: target.isPlaylist === true,
      ...(target.isPlaylist && target.videoCount > 0 ? { videoCount: target.videoCount } : {}),
      title: target.title,
      thumbnail: target.thumbnail ?? '',
      template: templateValue
    }, undefined, { askNotificationPermission })
  } catch (error) {
    console.error(error)
    result = null
  }
  return { result, options }
}

function templateIcon(mode) {
  if (mode === 'audio') return ['fas', 'music']
  if (mode === 'subtitles') return ['fas', 'closed-captioning']
  return ['fas', 'film']
}

/**
 * @typedef DownloadMenu
 * @property {() => DownloadTarget} target
 * @property {() => void} customize opens the download prompt
 * @property {Function} t
 * @property {import('vue').Ref<string>} locale
 */

/**
 * Menu entries that start a download with any template, below an entry that
 * opens the download prompt to customize it first. The last used template is checked.
 * @param {DownloadMenu} menu
 */
export function downloadTemplateMenuItems({ target, customize, t, locale }) {
  const start = value => startTemplateDownload(value, target(), { t, locale: locale.value })
  const customTemplates = parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates)
  const lastUsed = store.getters.getYtDlpSelectedTemplate
  const templateItem = (value, label, mode) => ({
    type: 'radio',
    label,
    icon: templateIcon(mode),
    checked: value === lastUsed,
    enabled: true,
    run: () => start(value)
  })
  return [
    {
      label: t('Downloads.Customize Download'),
      icon: ['fas', 'sliders'],
      enabled: true,
      nearAnchor: true,
      run: customize
    },
    { type: 'separator' },
    ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => templateItem(template.value, template.label(t), template.options.mode)),
    ...(customTemplates.length > 0 ? [{ type: 'separator' }] : []),
    ...customTemplates.map(template => templateItem(`template:${template.name}`, template.name, template.options?.mode))
  ]
}

/**
 * A menu entry with {@link downloadTemplateMenuItems} as its submenu.
 * @param {DownloadMenu & { label: string, actionId?: string }} menu Shortcuts
 *   such as swipe actions run the entry itself, which opens the prompt.
 *   `actionId` identifies it for them.
 */
export function downloadMenuItem({ label, actionId, ...menu }) {
  return {
    label,
    ...(actionId ? { actionId } : {}),
    icon: ['fas', 'download'],
    enabled: true,
    run: menu.customize,
    submenu: downloadTemplateMenuItems(menu)
  }
}
