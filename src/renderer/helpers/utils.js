import { calculatePublishedDate, extractNumberFromString, escapeHTML, CHANNEL_HANDLE_REGEX } from './feed-metadata'
import { Browser } from '@capacitor/browser'
import { Clipboard } from '@capawesome/capacitor-clipboard'
import { Share } from '@capacitor/share'
import i18n from '../i18n/index'
import router from '../router/index'
import { getCapacitorTabService } from '../tabs/CapacitorTabService'
import { getTabNavigationService } from '../tabs/TabNavigationService'
import { rememberOpenedTabAvatar } from '../tabs/openedTabAvatars'
import { UnsupportedPlayerActions } from '../../constants'
import { getSearchHistoryEntryKey } from '../../search-history'
import { getPreferredShortThumbnailUrl } from './player/shorts'
import { isRoundedNumber } from './viewCounts'
import { blobToDataUrl } from './fileData'
import { saveAndroidFile } from './androidStorage'
import { morphIntoNewTab } from './viewTransitions'
import { isExternalMediaHistoryId } from './externalMediaHistory'
export { calculatePublishedDate, extractNumberFromString, escapeHTML, CHANNEL_HANDLE_REGEX }

// allowed characters in channel handle: A-Z, a-z, 0-9, -, _, .
// https://support.google.com/youtube/answer/11585688#change_handle

/**
 * @param {string} sortPreference
 * @returns {string[]}
 */
export function getIconForSortPreference(sortPreference) {
  switch (sortPreference) {
    case 'name_descending':
    case 'author_descending':
    case 'video_title_descending':
      // text descending
      return ['fas', 'arrow-down-z-a']
    case 'name_ascending':
    case 'author_ascending':
    case 'video_title_ascending':
      // text ascending
      return ['fas', 'arrow-down-a-z']
    case 'latest_updated_first':
    case 'last_upload_descending':
    case 'latest_created_first':
    case 'latest_played_first':
    case 'date_added_descending':
    case 'published_descending':
    case 'video_duration_descending':
    case 'last':
    case 'newest':
    case 'popular':
    case 'relevance':
    case 'custom':
    case 'most_videos':
      // quantity descending
      return ['fas', 'arrow-down-wide-short']
    case 'earliest_updated_first':
    case 'earliest_created_first':
    case 'earliest_played_first':
    case 'date_added_ascending':
    case 'published_ascending':
    case 'video_duration_ascending':
    case 'oldest':
    case 'last_upload_ascending':
    case 'fewest_videos':
    default:
      // quantity ascending
      return ['fas', 'arrow-down-short-wide']
  }
}

/**
 * @param {import('youtubei.js/dist/src/parser/classes/PlayerStoryboardSpec').StoryboardData} storyboard
 * @param {number} videoLengthSeconds
 * @returns {string}
 */
export function buildVTTFileLocally(storyboard, videoLengthSeconds) {
  let vttString = 'WEBVTT\n\n'
  // how many images are in one image
  const numberOfSubImagesPerImage = storyboard.columns * storyboard.rows
  // the number of storyboard images
  const numberOfImages = Math.ceil(storyboard.thumbnail_count / numberOfSubImagesPerImage)
  let intervalInSeconds
  if (storyboard.interval > 0) {
    intervalInSeconds = storyboard.interval / 1000
  } else {
    intervalInSeconds = videoLengthSeconds / (numberOfImages * numberOfSubImagesPerImage)
  }
  let startHours = 0
  let startMinutes = 0
  let startSeconds = 0
  let endHours = 0
  let endMinutes = 0
  let endSeconds = intervalInSeconds
  for (let i = 0; i < numberOfImages; i++) {
    const currentUrl = storyboard.template_url.replace('$M.jpg', `${i}.jpg`)
    let xCoord = 0
    let yCoord = 0
    for (let j = 0; j < numberOfSubImagesPerImage; j++) {
      // add the timestamp information
      const paddedStartHours = startHours.toString().padStart(2, '0')
      const paddedStartMinutes = startMinutes.toString().padStart(2, '0')
      const paddedStartSeconds = startSeconds.toFixed(3).padStart(6, '0')
      const paddedEndHours = endHours.toString().padStart(2, '0')
      const paddedEndMinutes = endMinutes.toString().padStart(2, '0')
      const paddedEndSeconds = endSeconds.toFixed(3).padStart(6, '0')
      vttString += `${paddedStartHours}:${paddedStartMinutes}:${paddedStartSeconds} --> ${paddedEndHours}:${paddedEndMinutes}:${paddedEndSeconds}\n`
      // add the current image url as well as the x, y, width, height information
      vttString += `${currentUrl}#xywh=${xCoord},${yCoord},${storyboard.thumbnail_width},${storyboard.thumbnail_height}\n\n`
      // update the variables
      startHours = endHours
      startMinutes = endMinutes
      startSeconds = endSeconds
      endSeconds += intervalInSeconds
      if (endSeconds >= 60) {
        endSeconds -= 60
        endMinutes += 1
      }
      if (endMinutes >= 60) {
        endMinutes -= 60
        endHours += 1
      }
      // x coordinate can only be smaller than the width of one subimage * the number of subimages per row
      xCoord = (xCoord + storyboard.thumbnail_width) % (storyboard.thumbnail_width * storyboard.columns)
      // only if the x coordinate is , so in a new row, we have to update the y coordinate
      if (xCoord === 0) {
        yCoord += storyboard.thumbnail_height
      }
    }
  }
  return vttString
}

/**
 * @param {{ startSeconds: number, endSeconds: number, title: string }[]} chapters
 */
export function buildChaptersVttFile(chapters) {
  const blocks = ['WEBVTT']

  for (const chapter of chapters) {
    blocks.push(`\
${secondsToVttTimestamp(chapter.startSeconds)} --> ${secondsToVttTimestamp(chapter.endSeconds)}
${chapter.title.trim()}`)
  }

  return blocks.join('\n\n') + '\n'
}

/**
 * @param {number} seconds
 */
function secondsToVttTimestamp(seconds) {
  const formattedHours = Math.trunc(seconds / 3600).toFixed(0).padStart(2, '0')
  seconds %= 3600

  const formattedMinutes = Math.trunc(seconds / 60).toFixed(0).padStart(2, '0')
  seconds %= 60

  const formattedSeconds = seconds.toFixed(3).padStart(6, '0')

  return `${formattedHours}:${formattedMinutes}:${formattedSeconds}`
}

/**
 * Builds a maximum-quality thumbnail URL for a video, honouring the current backend
 * and the user's thumbnail preference. Handy for toasts that reference a single
 * video by id. Returns null when thumbnails are hidden, so callers can omit the
 * image entirely rather than showing a meaningless placeholder.
 * @param {string} videoId
 * @param {'local' | 'invidious' | 'yattee'} backendPreference
 * @param {string} currentInvidiousInstanceUrl
 * @param {'' | 'hidden' | 'start' | 'middle' | 'end'} thumbnailPreference
 * @param {boolean} portrait
 * @returns {string | null}
 */
export function getVideoThumbnailUrl(videoId, backendPreference, currentInvidiousInstanceUrl, thumbnailPreference = '', portrait = false) {
  if (thumbnailPreference === 'hidden') {
    return null
  }

  const baseUrl = backendPreference === 'invidious'
    ? currentInvidiousInstanceUrl
    : 'https://i.ytimg.com'

  switch (thumbnailPreference) {
    case 'start':
      return `${baseUrl}/vi/${videoId}/${portrait ? 'oar1' : 'mq1'}.jpg`
    case 'middle':
      return `${baseUrl}/vi/${videoId}/${portrait ? 'oar2' : 'mq2'}.jpg`
    case 'end':
      return `${baseUrl}/vi/${videoId}/${portrait ? 'oar3' : 'mq3'}.jpg`
    default:
      return `${baseUrl}/vi/${videoId}/${portrait ? 'oardefault' : 'maxresdefault'}.jpg`
  }
}

/**
 * The thumbnail of a saved video, such as a playlist entry. Media from other
 * sites, keyed by its address, keeps the one saved with it, if any.
 * @param {{ videoId: string, thumbnail?: string }} video
 * @param {'local' | 'invidious' | 'yattee'} backendPreference
 * @param {string} currentInvidiousInstanceUrl
 * @param {'' | 'hidden' | 'start' | 'middle' | 'end'} [thumbnailPreference]
 * @returns {string | null}
 */
export function getSavedVideoThumbnailUrl(video, backendPreference, currentInvidiousInstanceUrl, thumbnailPreference = '') {
  if (isExternalMediaHistoryId(video.videoId)) {
    return thumbnailPreference !== 'hidden' && typeof video.thumbnail === 'string' && /^https?:\/\//i.test(video.thumbnail) ? video.thumbnail : null
  }
  return getVideoThumbnailUrl(video.videoId, backendPreference, currentInvidiousInstanceUrl, thumbnailPreference)
}

/**
 * The 320x180 thumbnail of a video, following the thumbnail settings, for
 * lists, widgets and notifications. Some videos lack the default maximum
 * resolution image, and the medium one is large enough for them.
 * @param {string} videoId
 * @param {{ getBackendPreference: 'local' | 'invidious' | 'yattee', getCurrentInvidiousInstanceUrl: string, getThumbnailPreference: '' | 'hidden' | 'start' | 'middle' | 'end' }} getters
 * @returns {string | null}
 */
export function getMediumVideoThumbnailUrl(videoId, getters) {
  return getVideoThumbnailUrl(videoId, getters.getBackendPreference,
    getters.getCurrentInvidiousInstanceUrl, getters.getThumbnailPreference)
    ?.replace(/\/maxresdefault\.jpg$/, '/mqdefault.jpg') ?? null
}

/**
 * Resolves a Shorts thumbnail consistently for cards, navigation previews, and
 * the player poster. YouTube's selected portrait image wins for the default
 * preference; explicit frame preferences still use their generated URLs.
 * @param {{ videoId: string, thumbnailUrl?: string, lowResolutionThumbnailUrl?: string } | null | undefined} video
 * @param {'local' | 'invidious' | 'yattee'} backendPreference
 * @param {string} currentInvidiousInstanceUrl
 * @param {'' | 'hidden' | 'start' | 'middle' | 'end'} thumbnailPreference
 * @param {boolean} dataSaver
 * @returns {string | null}
 */
export function getShortThumbnailUrl(video, backendPreference, currentInvidiousInstanceUrl, thumbnailPreference = '', dataSaver = false) {
  if (!video?.videoId) {
    return null
  }

  const fallbackUrl = getVideoThumbnailUrl(
    video.videoId,
    backendPreference,
    currentInvidiousInstanceUrl,
    thumbnailPreference,
    true
  )

  const preferredVideo = dataSaver && video.lowResolutionThumbnailUrl
    ? { ...video, thumbnailUrl: video.lowResolutionThumbnailUrl }
    : video
  return getPreferredShortThumbnailUrl(preferredVideo, thumbnailPreference, fallbackUrl)
}

export const ToastEventBus = new EventTarget()
// Bounded, as hosts like tvOS show toasts natively and never mount FtToast.
const MAX_PENDING_TOAST_EVENTS = 20
const pendingToastEvents = []
let toastListenerReady = false

/** Replays toasts emitted before the lazily mounted FtToast component attached. */
export function markToastListenerReady() {
  toastListenerReady = true
  const queued = pendingToastEvents.splice(0)
  for (const detail of queued) {
    ToastEventBus.dispatchEvent(new CustomEvent('toast-open', { detail }))
  }
}

export function resetToastListenerReady() {
  toastListenerReady = false
}

/** Icon shown on toasts that report a failure */
export const ERROR_TOAST_ICON = ['fas', 'circle-exclamation']

/**
 * @typedef {object} ToastOptions
 * @property {string | (({elapsedMs: number, remainingMs: number}) => string)} message
 * @property {number} [time]
 * @property {Function} [action]
 * @property {boolean} [dismissOnAction] close the toast after its main action, defaults to true
 * @property {{ label: string, action?: Function, primary?: boolean, icon?: [string, string] }[]} [buttons]
 * @property {'open-sync-settings' | null} [buttonAction] predefined action for cross-window notifications
 * @property {boolean} [verticalButtons] whether buttons should be stacked vertically
 * @property {boolean} [dismissible] whether Escape and swipe gestures can dismiss the toast
 * @property {AbortSignal} [abortSignal]
 * @property {string | null} [image] optional image URL (e.g. a video thumbnail) shown alongside the message
 * @property {boolean} [avatar] shows the image as a round avatar, with the icon as its fallback
 * @property {[string, string]} [icon] optional semantic icon (e.g. `['fas', 'trash']`) shown
 *   alongside the message, ignored when an image is given unless it is an avatar
 * @property {boolean} [important] keeps the toast when only important notifications are allowed,
 *   for reminders the user set up. Errors, warnings, and toasts with buttons other than Undo are kept regardless
 */

/**
 * @param {string | (({elapsedMs: number, remainingMs: number}) => string) | ToastOptions} message
 *   the message to display, or an options object for more control (e.g. to show an image or icon)
 * @param {number} time
 * @param {Function} action
 * @param {AbortSignal} abortSignal
 */
export function showToast(message, time = null, action = null, abortSignal = null) {
  let image = null
  let avatar = false
  let icon = null
  let buttons = []
  let buttonAction = null
  let verticalButtons = false
  let dismissible = true
  let dismissOnAction = true
  let important = false

  // Allow calling with a single options object while staying backwards compatible
  // with the positional (message, time, action, abortSignal) signature
  if (message !== null && typeof message === 'object') {
    ({ message, time = null, action = null, abortSignal = null, image = null, avatar = false, icon = null, buttons = [], buttonAction = null, verticalButtons = false, dismissible = true, dismissOnAction = true, important = false } = message)
  }

  // Sometimes caller just pass user setting based value in and it can be zero
  if (time === 0) {
    console.warn('showToast called with time: 0', { message, time, action, abortSignal })
    return
  }

  const detail = {
    message,
    time,
    action,
    abortSignal,
    image,
    avatar,
    icon,
    buttons,
    buttonAction,
    verticalButtons,
    dismissible,
    dismissOnAction,
    important,
  }
  if (!toastListenerReady) {
    pendingToastEvents.push(detail)
    if (pendingToastEvents.length > MAX_PENDING_TOAST_EVENTS) pendingToastEvents.shift()
  }
  ToastEventBus.dispatchEvent(new CustomEvent('toast-open', { detail }))
}

/**
 * @param {string} backend the preferred backend
 * @returns {string} the label for errors of the Invidious-compatible API
 */
export function getInvidiousApiErrorMessage(backend) {
  return backend === 'yattee'
    ? i18n.global.t('Yattee Server.API Error (Click to copy)')
    : i18n.global.t('Invidious API Error (Click to copy)')
}

/**
 * Announce every direct retry, including requests made by background tabs.
 * @param {string} [backend] the preferred backend that failed
 */
export function showInvidiousFallbackToast(backend = 'invidious') {
  const message = backend === 'yattee'
    ? i18n.global.t('Yattee Fallback Warning')
    : i18n.global.t('Invidious Fallback Warning')
  showToastOnAllTabs(message, 10000, ['fas', 'triangle-exclamation'])
}

/**
 * Shows a toast in every window and tab.
 * @param {string} message
 * @param {number} time
 * @param {[string, string] | null} icon optional semantic icon shown alongside the message
 * @param {'open-sync-settings' | null} buttonAction optional predefined action
 */
export function showToastOnAllTabs(message, time = null, icon = null, buttonAction = null) {
  if (process.env.IS_ELECTRON) {
    window.ftElectron.showToastOnAllTabs(message, time, icon, buttonAction)
  } else {
    showToast({ message, time, icon, buttonAction })
  }
}

/** @returns {Promise<string>} */
export async function readClipboard() {
  if (process.env.IS_ELECTRON) return window.ftElectron.readClipboard()
  if (process.env.IS_CAPACITOR) {
    try {
      const { type, value } = await Clipboard.read()
      if (type === 'HTML') {
        const template = document.createElement('template')
        template.innerHTML = value
        return template.content.textContent ?? ''
      }
      return type === 'TEXT' || type === 'URL' ? value : ''
    } catch (error) {
      if (error.code === 'EMPTY_CLIPBOARD') return ''
      throw error
    }
  }
  return navigator.clipboard.readText()
}

/**
 * This writes to the clipboard. If an error occurs during the copy,
 * a toast with the error is shown. If the copy is successful and
 * there is a success message, a toast with that message is shown.
 * @param {string|Error|Blob} content the content to be copied to the clipboard (text, an error copied as its message, or an image Blob)
 * @param {object} [options] - Optional settings for the copy operation.
 * @param {null|string} options.messageOnSuccess the message to be displayed as a toast when the copy succeeds (optional)
 * @param {null|string} options.messageOnError the message to be displayed as a toast when the copy fails (optional)
 * @param {boolean} [options.sensitive] keep the content out of the error log, for secrets
 * @returns {Promise<boolean>} whether the content was copied
 */
export async function copyToClipboard(content, { messageOnSuccess = null, messageOnError = null, sensitive = false } = {}) {
  const useCapacitorClipboard = process.env.IS_CAPACITOR
  if (useCapacitorClipboard || (navigator.clipboard !== undefined && window.isSecureContext)) {
    try {
      if (useCapacitorClipboard) {
        if (content instanceof Blob) {
          await Clipboard.write({ image: await blobToDataUrl(content), label: 'OpenTubeX' })
        } else {
          // The native bridge serializes options as JSON, which turns non-string values such as errors into {}
          await Clipboard.write({ text: String(content), label: 'OpenTubeX' })
        }
      } else if (content instanceof Blob) {
        await navigator.clipboard.write([
          new ClipboardItem({
            [content.type]: content
          })
        ])
      } else {
        await navigator.clipboard.writeText(content)
      }

      if (messageOnSuccess !== null) {
        showToast({ message: messageOnSuccess, icon: ['fas', 'copy'] })
      }
      return true
    } catch (error) {
      if (content instanceof Blob) {
        console.error('Failed to copy clipboard data of type', content.type, error)
      } else if (sensitive) {
        console.error('Failed to copy content to clipboard', error)
      } else {
        console.error('Failed to copy content to clipboard', content, error)
      }
      showToast({
        message: messageOnError !== null
          ? `${messageOnError}: ${error}`
          : `${i18n.global.t('Clipboard.Copy failed')}: ${error}`,
        time: 5000,
        icon: ERROR_TOAST_ICON,
      })
    }
  } else {
    showToast({
      message: i18n.global.t('Clipboard.Cannot access clipboard without a secure connection'),
      time: 5000,
      icon: ERROR_TOAST_ICON,
    })
  }
  return false
}

// API requests often fail together. Show at most one error toast every 10 seconds.
let lastApiErrorToastAt = Number.NEGATIVE_INFINITY

/**
 * Shows an error toast for a failed request, which copies the error to the
 * clipboard when clicked.
 * @param {string} message the message describing what failed
 * @param {Error | string} error the error to report and make copyable
 * @param {(options: ToastOptions) => void} [show] toast function to use,
 *   e.g. the tab-scoped one from {@link import('../composables/useTabToast').useTabToast}
 */
export function showApiErrorToast(message, error, show = showToast) {
  const now = Date.now()
  if (now - lastApiErrorToastAt < 10000) return
  lastApiErrorToastAt = now
  show({
    message: `${message}: ${error}`,
    time: 10000,
    action: () => {
      copyToClipboard(error)
    },
    icon: ERROR_TOAST_ICON,
  })
}

/**
 * Opens a link in the default web browser or a new tab in the web builds
 * @param {string} url the URL to open
 * @param {object} [options]
 * @param {boolean} [options.background] keep the app in front of the browser (desktop middle-click)
 */
export async function openExternalLink(url, { background = false } = {}) {
  if (process.env.IS_CAPACITOR) {
    await Browser.open({ url })
    return
  }

  if (process.env.IS_ELECTRON && background) {
    await window.ftElectron.openExternalLinkInBackground(url)
    return
  }

  window.open(url, '_blank', 'noreferrer')
}

/**
 * Opens the platform's native share picker for a public link.
 * @param {string} url the URL to share
 */
export async function shareLink(url) {
  try {
    if (process.env.IS_ELECTRON) await window.ftElectron.shareLink(url)
    else await Share.share({ url })
  } catch (error) {
    // The Android plugin rejects when the user dismisses the picker.
    if (error.message === 'Share canceled') return
    showApiErrorToast(i18n.global.t('Share.Share failed'), error)
  }
}

/** Ctrl+Alt+middle-click opens an internal link without loading its tab. */
export function isUnloadedBackgroundTabClick(event) {
  return process.env.IS_ELECTRON && event?.type === 'auxclick' && event.button === 1 &&
    event.ctrlKey && event.altKey && !event.shiftKey
}

/**
 * Opens an internal path in the same window, a new tab, or a new window.
 * Optionally with query params and setting the contents of the search bar in the new window.
 * @param {object} params
 * @param {string} params.path the internal path to open
 * @param {boolean} [params.doCreateNewWindow] set to true to open a new window (Shift+click)
 * @param {boolean} [params.doCreateNewTab] set to true to open in a new tab (Ctrl/Cmd+click or middle-click)
 * @param {boolean} [params.makeActive=true] set to false to open tab in background (only used when doCreateNewTab is true)
 * @param {boolean} [params.lazyLoad=false] set to true to leave a background tab unloaded
 * @param {boolean} [params.incognito=false] set to true to open the new tab as an incognito tab
 * @param {string} [params.title] initial title for the destination
 * @param {string | null} [params.thumbnail] image for the Android background-tab confirmation
 * @param {string | null} [params.avatar] creator avatar a video or media tab shows until its page loads
 * @param {object} [params.query] the query params to use (optional)
 * @param {string} [params.searchQueryText] the text to show in the search bar in the new window (optional)
 * @param {EventTarget | null} [params.morphFrom] the clicked element, which morphs into the new tab
 */
export function openInternalPath({ path, query = undefined, doCreateNewWindow = false, doCreateNewTab = false, makeActive = true, lazyLoad = false, incognito = false, title = undefined, thumbnail = null, avatar = null, searchQueryText = null, morphFrom = null }) {
  // A new window has its own renderer, which loads the avatar with the page.
  if (!doCreateNewWindow) rememberOpenedTabAvatar(path, query, avatar)

  if (process.env.IS_ELECTRON) {
    if (doCreateNewTab) {
      // Open in new tab
      let route = path
      if (route.startsWith('/')) {
        route = route.substring(1)
      }
      const createTab = () => window.ftElectron.tabs.create({
        route,
        query,
        title,
        makeActive,
        lazyLoad,
        ...(incognito && { isIncognito: true }),
        inheritFromOpener: true,
        openerTabId: getTabNavigationService().getPresentedTabId(),
        preloadInBackground: !makeActive && !lazyLoad && path.startsWith('/watch/')
      })
      const creation = morphFrom ? morphIntoNewTab(morphFrom, createTab) : createTab()
      if (!makeActive) {
        // Opening it is seeing its news, though its page waits for the tab to be
        // selected. Incognito tabs leave no trace.
        creation
          .then(async tab => {
            if (!tab || tab.isIncognito) return
            const { markBackgroundTabNotificationsRead } = await import('./notificationHistory')
            await markBackgroundTabNotificationsRead(path, query)
          })
          .catch(error => console.error('Failed to mark the news of a background tab read', error))
      }
      const videoId = /^\/watch\/([^/]+)/.exec(path)?.[1]
      if (lazyLoad && !makeActive && videoId) {
        // Its Watch page, which marks the video as seen, loads only once the
        // tab is opened. Incognito tabs leave it new.
        creation
          .then(async tab => {
            if (!tab || tab.isIncognito) return
            const { default: store } = await import('../store/index')
            await store.dispatch('markSubscriptionVideoAsSeen', videoId)
          })
          .catch(error => console.error('Failed to mark an unloaded video tab as seen', error))
      }
      if (lazyLoad && !makeActive && !title) {
        creation
          .then(async tab => {
            if (!tab) return
            const { resolveUnloadedTabTitle } = await import('./unloadedTabTitles')
            await resolveUnloadedTabTitle(tab.id, path, query)
          })
          .catch(error => console.error('Failed to title an unloaded tab', error))
      }
      return creation
    } else if (doCreateNewWindow) {
      // Open in new window
      window.ftElectron.openInNewWindow(path, query, searchQueryText, incognito, title)
    } else {
      // Navigate in the presented logical tab.
      getTabNavigationService().pushPresented({
        path,
        query,
        state: title ? { tabTitle: title } : undefined
      })
    }
  } else if (process.env.IS_CAPACITOR) {
    if ((doCreateNewTab || doCreateNewWindow) && getCapacitorTabService().tabsEnabled) {
      const service = getCapacitorTabService()
      return service.createTab({ path, query }, title, makeActive, { incognito, fromLink: true }).then(tabId => {
        if (tabId && !makeActive) {
          if (!process.env.IS_IOS) {
            showToast({ message: i18n.global.t('Context Menu.Opened in a Background Tab'), image: thumbnail })
          }
          // As in Electron. Incognito tabs, also those opened from one, leave no trace.
          if (!service.store.getters.getTabIncognito(tabId)) {
            import('./notificationHistory')
              .then(({ markBackgroundTabNotificationsRead }) => markBackgroundTabNotificationsRead(path, query))
              .catch(error => console.error('Failed to mark the news of a background tab read', error))
          }
        }
        return tabId
      })
    }

    return getTabNavigationService().pushPresented({
      path,
      query,
      state: title ? { tabTitle: title } : undefined
    })
  } else {
    // The web build has no tabs or windows of its own, so a Ctrl/middle/Shift+click
    // is handed to the browser, pointed at this app's route for the destination
    // instead of the external URL the click started from.
    if (doCreateNewTab || doCreateNewWindow) {
      const { href } = router.resolve({ path, query })

      // `window.open` returns null when a popup blocker steps in,
      // navigating in place is better than doing nothing at all
      if (window.open(href, '_blank', doCreateNewWindow ? 'popup' : undefined) != null) {
        return
      }
    }

    router.push({
      path,
      query,
      state: title ? { tabTitle: title } : undefined
    })
  }
}

/** Extensions that mobile pickers cannot match, so they let the user select any file */
const UNTYPED_PICKER_EXTENSIONS = new Set(['.db', '.opml', '.srt', '.vtt'])

/**
 * @param {string} fileTypeDescription
 * @param {{[key: string]: string | string[]}} acceptedTypes
 * @param {string} [rememberDirectoryId]
 * @param {'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos'} [startInDirectory]
 * @param {boolean} [multiple]
 * @returns {Promise<File[]>} No files when the picker was canceled.
 */
export async function pickFilesWithPicker(
  fileTypeDescription,
  acceptedTypes,
  rememberDirectoryId,
  startInDirectory,
  multiple = true
) {
  let files

  // Only supported in Electron and desktop Chromium browsers
  // https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker#browser_compatibility
  // As we know it is supported in Electron, adding the build flag means we can skip the runtime check in Electron
  // and allow the minifier to remove the unused else block
  if (process.env.IS_ELECTRON || 'showOpenFilePicker' in window) {
    try {
      /** @type {FileSystemFileHandle[]} */
      const handles = await window.showOpenFilePicker({
        excludeAcceptAllOption: true,
        multiple,
        id: rememberDirectoryId,
        startIn: startInDirectory,
        types: [{
          description: fileTypeDescription,
          accept: Object.fromEntries(Object.entries(acceptedTypes).map(([type, extensions]) => [
            type,
            Array.isArray(extensions) ? extensions : [extensions]
          ]))
        }],
      })

      files = await Promise.all(handles.map(handle => handle.getFile()))
    } catch (error) {
      // user pressed cancel in the file picker
      if (error.name === 'AbortError') {
        return []
      }

      throw error
    }
  } else {
    /** @type {File[]} */
    files = await new Promise((resolve) => {
      const extensions = Object.values(acceptedTypes).flat()

      const fileInput = document.createElement('input')
      fileInput.type = 'file'
      fileInput.multiple = multiple
      // WebKit's native picker cannot identify our line-delimited JSON .db files, and Android has
      // no MIME types for .db and .opml files, such as AntennaPod's OPML exports, or, on Android 8,
      // for subtitle files, so its picker greys them out. Let them select any file; importers still
      // validate the filename and contents.
      fileInput.accept = process.env.IS_CAPACITOR && extensions.some(extension => UNTYPED_PICKER_EXTENSIONS.has(extension))
        ? ''
        : extensions.join(',')
      fileInput.onchange = () => {
        resolve(Array.from(fileInput.files))
        fileInput.onchange = null
      }

      const listenForEnd = () => {
        // 1 second timeout on the response from the file picker to prevent awaiting forever
        setTimeout(() => {
          if (fileInput.files.length === 0 && typeof fileInput.onchange === 'function') {
            // if there are no files and the onchange has not been triggered, the file-picker was canceled
            resolve([])
            fileInput.onchange = null
          }
        }, 1000)
      }
      window.addEventListener('focus', listenForEnd, { once: true })
      fileInput.click()
    })
  }

  return files
}

/**
 * @param {string} fileTypeDescription
 * @param {{[key: string]: string | string[]}} acceptedTypes
 * @param {string} [rememberDirectoryId]
 * @param {'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos'} [startInDirectory]
 * @returns {Promise<File | null>}
 */
export async function pickFileWithPicker(fileTypeDescription, acceptedTypes, rememberDirectoryId, startInDirectory) {
  const [file] = await pickFilesWithPicker(fileTypeDescription, acceptedTypes, rememberDirectoryId, startInDirectory, false)
  return file ?? null
}

/**
 * @param {string} fileTypeDescription
 * @param {{[key: string]: string | string[]}} acceptedTypes
 * @param {string} [rememberDirectoryId]
 * @param {'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos'} [startInDirectory]
 * @returns {Promise<{ content: string, filename: string } | null>}
 */
export async function readFileWithPicker(fileTypeDescription, acceptedTypes, rememberDirectoryId, startInDirectory) {
  const file = await pickFileWithPicker(fileTypeDescription, acceptedTypes, rememberDirectoryId, startInDirectory)
  return file === null ? null : { content: await file.text(), filename: file.name }
}

/**
 * @param {string} fileName
 * @param {string | Blob | (() => Promise<Blob>)} content
 * @param {string} fileTypeDescription
 * @param {string} mimeType
 * @param {string} fileExtension
 * @param {string} [rememberDirectoryId]
 * @param {'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos'} [startInDirectory]
 * @param {string} [defaultDirectory] Native directory selected in settings.
 * @returns {Promise<boolean>}
 */
export async function writeFileWithPicker(
  fileName,
  content,
  fileTypeDescription,
  mimeType,
  fileExtension,
  rememberDirectoryId,
  startInDirectory,
  defaultDirectory
) {
  if (process.env.IS_CAPACITOR) {
    return saveAndroidFile(fileName, typeof content === 'function' ? await content() : content, mimeType, defaultDirectory)
  }
  // Only supported in Electron and desktop Chromium browsers
  // https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker#browser_compatibility
  // As we know it is supported in Electron, adding the build flag means we can skip the runtime check in Electron
  // and allow the minifier to remove the unused else block
  if (process.env.IS_ELECTRON || 'showSaveFilePicker' in window) {
    let writableFileStream

    try {
      /** @type {FileSystemFileHandle} */
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        excludeAcceptAllOption: true,
        multiple: false,
        id: rememberDirectoryId,
        startIn: startInDirectory,
        types: [{
          description: fileTypeDescription,
          accept: {
            [mimeType]: [fileExtension]
          }
        }],
      })

      // Prepare expensive exports only after the picker has consumed the click gesture.
      if (typeof content === 'function') content = await content()
      writableFileStream = await handle.createWritable()
      await writableFileStream.write(content)
    } catch (error) {
      // user pressed cancel in the file picker
      if (error.name === 'AbortError') {
        return false
      }

      throw error
    } finally {
      if (writableFileStream) {
        await writableFileStream.close()
      }
    }

    return true
  } else {
    if (typeof content === 'function') content = await content()
    if (typeof content === 'string') {
      content = new Blob([content], { type: mimeType })
    }

    const url = URL.createObjectURL(content)

    const downloadLink = document.createElement('a')
    downloadLink.download = encodeURIComponent(fileName)
    downloadLink.href = url
    downloadLink.click()

    // Small timeout to give the browser time to react to the click on the link
    setTimeout(() => {
      URL.revokeObjectURL(url)
    }, 1000)

    return true
  }
}

/**
 * This creates an absolute web url from a given path.
 * It will assume all given paths are relative to the current window location.
 * @param {string} path relative path to resource
 * @returns {string} absolute web path
 */
export function createWebURL(path) {
  const url = new URL(window.location.href)
  const { origin } = url
  let windowPath = url.pathname
  // Remove the html file name from the path
  if (windowPath.endsWith('.html')) {
    windowPath = windowPath.replace(/[^./]*\.html$/, '')
  }
  // Remove proceeding slash in given path if there is one
  if (path.startsWith('/')) {
    path = path.substring(1, path.length)
  }
  // Remove trailing slash if there is one
  if (windowPath.endsWith('/')) {
    windowPath = windowPath.substring(0, windowPath.length - 1)
  }
  return `${origin}${windowPath}/${path}`
}

/**
 * Like `createWebURL`, for the data files under `static/` that keep their
 * names between builds. The browser build adds a hash of their contents, so
 * the service worker and the HTTP cache cannot serve an older build's copy.
 * @param {string} path
 * @returns {string}
 */
export function createStaticDataURL(path) {
  const url = createWebURL(path)
  return process.env.STATIC_DATA_VERSION ? `${url}?v=${process.env.STATIC_DATA_VERSION}` : url
}

/**
 * This formats the duration of a video in seconds into a user friendly timestamp.
 * It will return strings like LIVE or UPCOMING, without making any changes
 * @param {string|number} lengthSeconds the video duration in seconds or the strings LIVE or UPCOMING
 * @returns {string} timestamp or LIVE or UPCOMING
 */
export function formatDurationAsTimestamp(lengthSeconds) {
  if (typeof lengthSeconds === 'string') {
    return lengthSeconds
  }

  // Media durations can include milliseconds; timestamps display whole seconds.
  lengthSeconds = Math.floor(lengthSeconds)

  // Match the player, which shows days past 24 hours (d:hh:mm:ss).
  const parts = [
    Math.floor(lengthSeconds / 86400),
    Math.floor(lengthSeconds / 3600) % 24,
    Math.floor(lengthSeconds / 60) % 60,
    lengthSeconds % 60
  ]
  // Drop leading zero units but always keep minutes and seconds.
  while (parts.length > 2 && parts[0] === 0) {
    parts.shift()
  }

  return parts.map((part, index) => index === 0 ? part : String(part).padStart(2, '0')).join(':')
}

/**
 * @param {{prioritize? : string, time?: string, duration?: string, features: string[]}?} filtersA
 * @param {{prioritize? : string, time?: string, duration?: string, features: string[]}?} filtersB
 * @returns {boolean}
 */
export function searchFiltersMatch(filtersA, filtersB) {
  return getSearchHistoryEntryKey('', filtersA) === getSearchHistoryEntryKey('', filtersB)
}

/**
 * @param {string} filenameOriginal
 * @returns {string}
 */
export function replaceFilenameForbiddenChars(filenameOriginal) {
  let filenameNew = filenameOriginal
  let forbiddenChars = {}
  switch (process.platform) {
    case 'win32':
      forbiddenChars = {
        '<': '＜', // U+FF1C
        '>': '＞', // U+FF1E
        ':': '：', // U+FF1A
        '"': '＂', // U+FF02
        '/': '／', // U+FF0F
        '\\': '＼', // U+FF3C
        '|': '｜', // U+FF5C
        '?': '？', // U+FF1F
        '*': '＊' // U+FF0A
      }
      break
    case 'darwin':
      forbiddenChars = { '/': '／', ':': '：' }
      break
    case 'linux':
      forbiddenChars = { '/': '／' }
      break
    default:
      break
  }

  for (const forbiddenChar in forbiddenChars) {
    filenameNew = filenameNew.replaceAll(forbiddenChar, forbiddenChars[forbiddenChar])
  }
  return filenameNew
}

/**
 * @returns {Promise<string>}
 */
export async function getSystemLocale() {
  let locale
  if (process.env.IS_ELECTRON) {
    locale = await window.ftElectron.getSystemLocale()
  } else {
    if (navigator && navigator.language) {
      locale = navigator.language
    }
  }

  return locale || 'en-US'
}

/**
 * Opens a video or playlist in the external player and reports the outcome.
 * Callers mark videos as watched or consume queue items only when this
 * resolves to true, so a canceled or failed launch leaves them untouched.
 * @param {import('../../main/externalPlayer').ExternalPlayerPayload} payload
 * @returns {Promise<boolean>} whether the player started
 */
export async function openInExternalPlayer(payload) {
  const result = await window.ftElectron.openInExternalPlayer(payload)
  if (result == null) return false
  const { externalPlayer, unsupportedActions, isPlaylist, status } = result

  if (status !== 'opened') {
    showToast({
      message: status === 'cancelled'
        ? i18n.global.t('Video.External Player.LaunchCanceledTemplate', { externalPlayer })
        : i18n.global.t('Video.External Player.LaunchFailedTemplate', { externalPlayer }),
      icon: ['fas', status === 'cancelled' ? 'xmark' : 'circle-exclamation'],
    })
    return false
  }

  for (const action of unsupportedActions) {
    showExternalPlayerUnsupportedActionToast(externalPlayer, action)
  }

  const videoOrPlaylist = isPlaylist
    ? i18n.global.t('Video.External Player.playlist')
    : i18n.global.t('Video.External Player.video')

  showToast({
    message: i18n.global.t('Video.External Player.OpeningTemplate', { videoOrPlaylist, externalPlayer }),
    icon: ['fas', 'external-player'],
  })
  return true
}

/**
 * @param {string} externalPlayer
 * @param {import('../../constants').UnsupportedPlayerAction} action
 */
export function showExternalPlayerUnsupportedActionToast(externalPlayer, action) {
  let actionString = ''

  switch (action) {
    case UnsupportedPlayerActions.STARTING_VIDEO_AT_OFFSET:
      actionString = i18n.global.t('Video.External Player.Unsupported Actions.starting video at offset')
      break
    case UnsupportedPlayerActions.PLAYBACK_RATE:
      actionString = i18n.global.t('Video.External Player.Unsupported Actions.setting a playback rate')
      break
    case UnsupportedPlayerActions.OPENING_PLAYLISTS:
      actionString = i18n.global.t('Video.External Player.Unsupported Actions.opening playlists')
      break
    case UnsupportedPlayerActions.PLAYLIST_SPECIFIC_VIDEO:
      actionString = i18n.global.t('Video.External Player.Unsupported Actions.opening specific video in a playlist (falling back to opening the video)')
      break
    case UnsupportedPlayerActions.PLAYLIST_REVERSE:
      actionString = i18n.global.t('Video.External Player.Unsupported Actions.reversing playlists')
      break
    case UnsupportedPlayerActions.PLAYLIST_SHUFFLE:
      actionString = i18n.global.t('Video.External Player.Unsupported Actions.shuffling playlists')
      break
    case UnsupportedPlayerActions.PLAYLIST_LOOP:
      actionString = i18n.global.t('Video.External Player.Unsupported Actions.looping playlists')
      break
  }

  const message = i18n.global.t('Video.External Player.UnsupportedActionTemplate', {
    externalPlayer, action: actionString
  })
  showToast({ message, icon: ['fas', 'triangle-exclamation'] })
}

export function getVideoParamsFromUrl(url) {
  /** @type {URL} */
  let urlObject
  const paramsObject = { videoId: null, timestamp: null, playlistId: null, commentId: null, isShort: false }
  try {
    urlObject = new URL(url)
  } catch {
    return paramsObject
  }

  function extractParams(videoId) {
    paramsObject.videoId = videoId
    paramsObject.commentId = urlObject.searchParams.get('lc')
    let timestamp = urlObject.searchParams.get('t')
    if (timestamp && (timestamp.includes('h') || timestamp.includes('m') || timestamp.includes('s'))) {
      const { seconds, minutes, hours } = timestamp.match(/(?:(?<hours>(\d+))h)?(?:(?<minutes>(\d+))m)?(?:(?<seconds>(\d+))s)?/).groups
      let time = 0

      if (seconds) {
        time += Number(seconds)
      }

      if (minutes) {
        time += 60 * Number(minutes)
      }

      if (hours) {
        time += 3600 * Number(hours)
      }

      timestamp = time
    }
    paramsObject.timestamp = timestamp
  }

  const extractors = [
    // anything with /watch?v=
    function () {
      if (urlObject.pathname === '/watch' && urlObject.searchParams.has('v')) {
        extractParams(urlObject.searchParams.get('v').slice(0, 11))
        paramsObject.playlistId = urlObject.searchParams.get('list')
        return paramsObject
      }
    },
    // youtu.be
    function () {
      if (urlObject.host === 'youtu.be' && /^\/[\w-]{11,}/.test(urlObject.pathname)) {
        extractParams(urlObject.pathname.slice(1, 12))
        paramsObject.playlistId = urlObject.searchParams.get('list')
        return paramsObject
      }
    },
    // youtube.com/embed
    function () {
      if (/^\/embed\/[\w-]+$/.test(urlObject.pathname)) {
        const urlTail = urlObject.pathname.replace('/embed/', '')
        if (urlTail === 'videoseries') {
          paramsObject.playlistId = urlObject.searchParams.get('list')
        } else {
          extractParams(urlTail)
        }
        return paramsObject
      }
    },
    // youtube.com/shorts
    function () {
      if (/^\/shorts\/[\w-]+$/.test(urlObject.pathname)) {
        extractParams(urlObject.pathname.replace('/shorts/', ''))
        paramsObject.isShort = true
        return paramsObject
      }
    },
    // youtube.com/live
    function () {
      if (/^\/live\/[\w-]+$/.test(urlObject.pathname)) {
        extractParams(urlObject.pathname.replace('/live/', ''))
        return paramsObject
      }
    },
    // cloudtube
    function () {
      if (/^cadence\.(gq|moe)$/.test(urlObject.host) && /^\/cloudtube\/video\/[\w-]+$/.test(urlObject.pathname)) {
        extractParams(urlObject.pathname.slice('/cloudtube/video/'.length))
        return paramsObject
      }
    }
  ]

  return extractors.reduce((a, c) => a || c(), null) || paramsObject
}

const FIRST_LETTER_REGEX = /[\p{L}]/u
const DISTRACTION_FREE_REGEX_CACHE = new Map()

/**
 * This will match sequences of upper case characters and convert them into title cased words.
 * This will also match excessive strings of punctionation and convert them to one representative character
 * @param {string} title the title to process
 * @param {number} minUpperCase the minimum number of consecutive upper case characters to match
 * @returns {string} the title with upper case characters removed and punctuation normalized
 */
export function toDistractionFreeTitle(title, minUpperCase = 3) {
  const capitalizedWord = (word) => {
    const index = word.search(FIRST_LETTER_REGEX)
    if (index === -1) return word
    const chars = word.split('')
    chars[index] = chars[index].toUpperCase()
    return chars.join('')
  }

  let reg = DISTRACTION_FREE_REGEX_CACHE.get(minUpperCase)
  if (!reg) {
    reg = RegExp(`[\\p{Lu}']{${minUpperCase},}`, 'ug')
    DISTRACTION_FREE_REGEX_CACHE.set(minUpperCase, reg)
  }
  return title
    .replaceAll(/!{2,}/g, '!')
    .replaceAll(/[!?]{2,}/g, '?')
    .replace(reg, x => capitalizedWord(x.toLowerCase()))
}

// Constructing Intl formatters is expensive and some of them are used once per list item,
// so cache them per locale + options

/** @type {Map<string, Intl.NumberFormat>} */
const numberFormatCache = new Map()

/**
 * @param {number} number
 * @param {Intl.NumberFormatOptions?} options
 * @returns {string}
 */
export function formatNumber(number, options = undefined) {
  const locale = i18n.global.locale.value
  // Sorted keys give equivalent option objects the same formatter.
  const key = options ? `${locale}|${JSON.stringify(options, Object.keys(options).sort())}` : locale
  let formatter = numberFormatCache.get(key)

  if (!formatter) {
    formatter = new Intl.NumberFormat([locale, 'en'], options)
    numberFormatCache.set(key, formatter)
  }

  return formatter.format(number)
}

/**
 * Formats a view count, using compact notation (e.g. 14K, 3.5M) when YouTube gave us
 * an already rounded number, as the trailing zeros just waste space in that case.
 * @param {number} viewCount
 * @param {boolean} shorten the user's "Shorten View Counts" setting
 * @returns {string}
 */
export function formatViewCount(viewCount, shorten) {
  return formatNumber(viewCount, shorten && isRoundedNumber(viewCount) ? { notation: 'compact' } : undefined)
}

export function formatSubscriberCount(number) {
  // aligns with subscriber count precision outlined here: https://support.google.com/youtube/answer/6051134
  return formatNumber(number, number >= 1000 ? { notation: 'compact', maximumSignificantDigits: 3 } : undefined)
}

export function getTodayDateStrLocalTimezone() {
  const timeNow = new Date()
  // `Date#getTimezoneOffset` returns the difference, in minutes
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/getTimezoneOffset
  const timeNowStr = new Date(timeNow.getTime() - (timeNow.getTimezoneOffset() * 60000)).toISOString()
  // `Date#toISOString` returns string with `T` as date/time separator (ISO 8601 format)
  // e.g. 2011-10-05T14:48:00.000Z
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/toISOString
  return timeNowStr.split('T')[0]
}

/** @type {Map<string, Intl.RelativeTimeFormat>} */
const relativeTimeFormatCache = new Map()

/**
 * @param {string} locale
 * @param {Intl.RelativeTimeFormatOptions['numeric']} numeric
 * @returns {Intl.RelativeTimeFormat}
 */
export function getCachedRelativeTimeFormat(locale, numeric = 'always') {
  const key = `${locale}|${numeric}`
  let formatter = relativeTimeFormatCache.get(key)

  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat([locale, 'en'], { numeric })
    relativeTimeFormatCache.set(key, formatter)
  }

  return formatter
}

/**
 *
 * @param {number} date
 * @param {boolean} hideSeconds
 * @param {boolean} useThirtyDayMonths
 * @param {number} now
 * @returns {string}
 */
export function getRelativeTimeFromDate(date, hideSeconds = false, useThirtyDayMonths = true, now = Date.now()) {
  if (!date) {
    return ''
  }

  // Convert from ms to second
  // For easier code interpretation the value is made to be positive,
  // also for dates in the future, such as upcoming live streams
  const isFuture = date > now
  let timeDiffFromNow = Math.abs(now - date) / 1000
  let timeUnit = 'second'

  // Callers that hide seconds show past events, which only look upcoming
  // while their clock lags behind
  if (hideSeconds && (timeDiffFromNow < 60 || isFuture)) {
    return i18n.global.t('Moments Ago')
  }

  if (timeDiffFromNow >= 60) {
    timeDiffFromNow /= 60
    timeUnit = 'minute'
  }

  if (timeUnit === 'minute' && timeDiffFromNow >= 60) {
    timeDiffFromNow /= 60
    timeUnit = 'hour'
  }

  if (timeUnit === 'hour' && timeDiffFromNow >= 24) {
    timeDiffFromNow /= 24
    timeUnit = 'day'
  }

  const timeDiffFromNowDays = timeDiffFromNow
  if (timeUnit === 'day' && timeDiffFromNow >= 7) {
    timeDiffFromNow /= 7
    timeUnit = 'week'
  }

  /* Different months might have a different number of days.
    In some contexts, to ensure the display is fine, we use 31.
    In other contexts, like when working with calculatePublishedDate, we use 30. */
  const daysInMonth = useThirtyDayMonths ? 30 : 31
  if (timeUnit === 'week' && timeDiffFromNowDays >= daysInMonth) {
    timeDiffFromNow = timeDiffFromNowDays / daysInMonth
    timeUnit = 'month'
  }

  if (timeUnit === 'month' && timeDiffFromNow >= 12) {
    timeDiffFromNow /= 12
    timeUnit = 'year'
  }

  // Rounding down so that 1.x days ago is displayed as 1 day ago
  // Notice that past values are turned negative to be displayed as "ago",
  // and that future ones are at least 1, so nothing is due "in 0 seconds"
  const value = Math.floor(timeDiffFromNow)
  return getCachedRelativeTimeFormat(i18n.global.locale.value).format(isFuture ? Math.max(value, 1) : -value, timeUnit)
}

/**
 * Performs a deep copy of a javascript object
 * @template T
 * @param {T} obj
 * @returns {T}
 */
export function deepCopy(obj) {
  return JSON.parse(JSON.stringify(obj))
}

/**
 * Check if the `name` of the error is `TimeoutError` to know if the error was caused by a timeout or something else.
 * @param {number} timeoutMs
 * @param {RequestInfo|URL} input
 * @param {RequestInit?} init
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(timeoutMs, input, init) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)

  if (typeof init !== 'undefined') {
    init.signal = timeoutSignal
  } else {
    init = {
      signal: timeoutSignal
    }
  }

  try {
    return await fetch(input, init)
  } catch (err) {
    if (err.name === 'AbortError' && timeoutSignal.aborted) {
      // According to the spec, fetch should use the original abort reason.
      // Unfortunately chromium browsers always throw an AbortError, even when it was caused by a TimeoutError,
      // so we need manually throw the original abort reason
      // https://bugs.chromium.org/p/chromium/issues/detail?id=1431720
      throw timeoutSignal.reason
    } else {
      throw err
    }
  }
}

/**
 * @template T
 * @param {T[]} array
 * @returns {T}
 */
export function randomArrayItem(array) {
  return array[Math.floor(Math.random() * array.length)]
}

/**
 * @template T
 * @param {T[]} array
 * @param {T} entry
 */
export function removeFromArrayIfExists(array, entry) {
  const index = array.indexOf(entry)

  if (index !== -1) {
    array.splice(index, 1)
  }
}

/**
 * @param {string} text
 */
export function base64EncodeUtf8(text) {
  const bytes = new TextEncoder().encode(text)

  const binString = Array.from(bytes, (byte) => String.fromCodePoint(byte)).join('')
  return btoa(binString)
}

/**
 * @overload
 * @param {string} channelId
 * @param {'videos' | 'live' | 'shorts'} type
 * @param {'newest' | 'popular'} sortBy
 * @returns {string}
 *
 * @overload
 * @param {string} channelId
 * @param {'all'} type
 * @returns {string}
 *
 * @param {string} channelId
 * @param {'all' | 'videos' | 'live' | 'shorts'} type
 * @param {('newest' | 'popular')?} [sortBy]
 * @returns {string}
 */

export function getChannelPlaylistId(channelId, type, sortBy) {
  switch (type) {
    case 'videos':
      if (sortBy === 'popular') {
        return channelId.replace(/^UC/, 'UULP')
      } else {
        return channelId.replace(/^UC/, 'UULF')
      }
    case 'live':
      if (sortBy === 'popular') {
        return channelId.replace(/^UC/, 'UUPV')
      } else {
        return channelId.replace(/^UC/, 'UULV')
      }
    case 'shorts':
      if (sortBy === 'popular') {
        return channelId.replace(/^UC/, 'UUPS')
      } else {
        return channelId.replace(/^UC/, 'UUSH')
      }
    case 'all':
      return channelId.replace(/^UC/, 'UU')
  }
}

function getIndividualLocalizedShortcut(shortcut) {
  switch (shortcut) {
    case 'alt':
      return i18n.global.t('Keys.alt')
    case 'ctrl':
      return i18n.global.t('Keys.ctrl')
    case 'control':
      return i18n.global.t('Keys.ctrl')
    case 'shift':
      return i18n.global.t('Keys.shift')
    case 'enter':
      return i18n.global.t('Keys.enter')
    case 'plus':
      return i18n.global.t('Keys.plus')
    case 'arrowleft':
      return i18n.global.t('Keys.arrowleft')
    case 'arrowright':
      return i18n.global.t('Keys.arrowright')
    case 'arrowup':
      return i18n.global.t('Keys.arrowup')
    case 'arrowdown':
      return i18n.global.t('Keys.arrowdown')
    default:
      return shortcut
  }
}

function getMacIconForShortcut(shortcut) {
  switch (shortcut) {
    case 'option':
    case 'alt':
      return '⌥'
    case 'cmd':
    case 'ctrl':
      return '⌘'
    case 'control':
      return '⌃'
    case 'shift':
      return '⇧'
    case 'enter':
      return '⌤'
    case 'plus':
      return '+'
    case 'arrowleft':
      return '←'
    case 'arrowright':
      return '→'
    case 'arrowup':
      return '↑'
    case 'arrowdown':
      return '↓'
    default:
      return shortcut
  }
}

/**
 * @param {string} shortcut
 * @returns {string} the localized and recombined shortcut
 */
export function getLocalizedShortcut(shortcut) {
  const shortcuts = shortcut.split('+')

  if (process.platform === 'darwin') {
    const shortcutsAsIcons = shortcuts.map(shortcut => getMacIconForShortcut(shortcut))
    return shortcutsAsIcons.join('')
  } else {
    const localizedShortcuts = shortcuts.map((shortcut) => getIndividualLocalizedShortcut(shortcut))
    const shortcutJoinOperator = i18n.global.t('shortcutJoinOperator')
    return localizedShortcuts.join(shortcutJoinOperator)
  }
}

/**
 * @param {string} actionTitle
 * @param {string} shortcut
 * @returns {string} the localized action title with keyboard shortcut
 */
export function addKeyboardShortcutToActionTitle(actionTitle, shortcut) {
  if (!shortcut) {
    return actionTitle
  }

  return i18n.global.t('KeyboardShortcutTemplate', {
    label: actionTitle,
    shortcut
  })
}

/**
 * @param {string} localizedActionTitle
 * @param {string|string[]} sometimesManyUnlocalizedShortcuts
 * @returns {string} the localized action title with keyboard shortcut
 */
export function localizeAndAddKeyboardShortcutToActionTitle(localizedActionTitle, sometimesManyUnlocalizedShortcuts) {
  let unlocalizedShortcuts = sometimesManyUnlocalizedShortcuts
  if (!Array.isArray(sometimesManyUnlocalizedShortcuts)) {
    unlocalizedShortcuts = [unlocalizedShortcuts]
  }
  const localizedShortcuts = unlocalizedShortcuts
    .filter(Boolean)
    .map((s) => getLocalizedShortcut(s))
  const shortcutLabelSeparator = i18n.global.t('shortcutLabelSeparator')
  return addKeyboardShortcutToActionTitle(localizedActionTitle, localizedShortcuts.join(shortcutLabelSeparator))
}

/**
 * @template {Function} T
 * @param {T} func
 * @param {number} wait
 * @returns {T & { cancel: () => void }}
 */
export function debounce(func, wait) {
  let timeout

  // Using a fully fledged function here instead of an arrow function
  // so that we can get `this` and pass it onto the original function.
  // Vue components using the options API use `this` alot.
  const debounced = function (...args) {
    const context = this

    clearTimeout(timeout)

    timeout = setTimeout(() => {
      timeout = null
      func.apply(context, args)
    }, wait)
  }

  debounced.cancel = () => {
    clearTimeout(timeout)
    timeout = null
  }

  return debounced
}

/**
 * @template {Function} T
 * @param {T} func
 * @param {number} wait
 * @returns {T}
 */
export function throttle(func, wait) {
  let isWaiting

  // Using a fully fledged function here instead of an arrow function
  // so that we can get `this` and pass it onto the original function.
  // Vue components using the options API use `this` alot.
  return function (...args) {
    const context = this
    if (!isWaiting) {
      func.apply(context, args)

      isWaiting = true
      setTimeout(() => {
        isWaiting = false
      }, wait)
    }
  }
}

// Every list item of every feed can add an entry, so the cache is capped and
// evicts the oldest entries first rather than growing for the whole session.
const OEMBED_CACHE_LIMIT = 500
/** @type {Map<string, { title: string, author: string | null, fetchedAt: number }>} */
const oembedCache = new Map()
/** @type {Map<string, Promise<{ title: string, author: string | null, fetchedAt: number } | null>>} */
const oembedRequests = new Map()
// Videos that can't be embedded, private and missing ones answer the same way
// every time, so they are asked once per session, up to the same limit.
/** @type {Set<string>} */
const oembedUnavailable = new Set()

/**
 * @param {string} videoId
 * @param {{ title: string, author: string | null, fetchedAt: number }} info
 */
function cacheOembedInfo(videoId, info) {
  if (oembedCache.size >= OEMBED_CACHE_LIMIT) {
    // Map iterates in insertion order, so the first key is the oldest one.
    oembedCache.delete(oembedCache.keys().next().value)
  }

  oembedCache.set(videoId, info)
}

/**
 * The untranslated title and channel name of a video.
 * @param {string} videoId
 * @returns {{ title: string, author: string | null, fetchedAt: number } | null}
 */
export function getCachedOembedInfo(videoId) {
  return oembedCache.get(videoId) ?? null
}

/**
 * @param {string} videoId
 * @returns {string | null}
 */
export function getCachedOembedTitle(videoId) {
  return getCachedOembedInfo(videoId)?.title ?? null
}

/**
 * The untranslated title and channel name of a video, which YouTube's oEmbed endpoint keeps.
 * @param {string} videoId
 * @param {{ refresh?: boolean }} [options] refresh: look them up again instead of using the cached ones
 * @returns {Promise<{ title: string, author: string | null, fetchedAt: number } | null>}
 */
export async function getOembedInfo(videoId, { refresh = false } = {}) {
  const cachedInfo = getCachedOembedInfo(videoId)
  if (cachedInfo !== null && !refresh) {
    return cachedInfo
  }

  if (oembedUnavailable.has(videoId)) {
    return null
  }

  if (oembedRequests.has(videoId)) {
    return oembedRequests.get(videoId)
  }

  const request = (async () => {
    // A title can be renamed while the request is in flight, so the lookup
    // counts from when it started.
    const fetchedAt = Date.now()
    try {
      const response = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}`)
      // 401, 403 and 404, as fetchOriginalTitle in the main process knows too
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
        if (oembedUnavailable.size >= OEMBED_CACHE_LIMIT) {
          oembedUnavailable.delete(oembedUnavailable.values().next().value)
        }
        oembedUnavailable.add(videoId)
        return null
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const oembedInfo = await response.json()
      if (typeof oembedInfo.title === 'string' && oembedInfo.title.length > 0) {
        const info = {
          title: oembedInfo.title,
          author: typeof oembedInfo.author_name === 'string' && oembedInfo.author_name.length > 0 ? oembedInfo.author_name : null,
          fetchedAt
        }
        cacheOembedInfo(videoId, info)
        return info
      }
    } catch (error) {
      console.error(`Failed to fetch oEmbed info for ${videoId}: ${error}`)
    } finally {
      oembedRequests.delete(videoId)
    }

    return null
  })()

  oembedRequests.set(videoId, request)
  return request
}

/**
 * @param {string} videoId
 * @returns {Promise<string | null>}
 */
export async function getOembedTitle(videoId) {
  return (await getOembedInfo(videoId))?.title ?? null
}
