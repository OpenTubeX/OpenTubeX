// @ts-check
// Everything about watching a video, which loads with the first one.
import { nextTick, toValue } from 'vue'
import { runAppExitTasks } from '../../renderer/helpers/appExit'
import { rateVideo } from '../../renderer/helpers/accountRatings'
import { OPEN_MOBILE_CONTEXT_MENU_EVENT } from '../../renderer/helpers/buttonMenu'
import { downloadTemplateMenuItems } from '../../renderer/helpers/templateDownloads'
import { removeChannelPreference } from '../../renderer/helpers/channel-preferences'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { startDownloads } from '../boot.js'
import { emit } from '../transport.js'
import { isWatchRoute, resolveRoute } from './router.js'
import { addSession, findTabSession, openSessions, removeSession } from './sessions.js'
import { runToolbarAction } from './views/toolbarAction.js'
import { readPart } from './views/video.js'
import { WatchSession } from './WatchSession.js'

export { loadCaptions, readLocalCaptions } from './captions.js'
export { categoryVoteOptions } from './sponsorBlock.js'
export { htmlToSpans } from './richText.js'
export { createCommentPage } from './commentPage.js'
export * from './views/index.js'

/** @typedef {import('./WatchSession.js').WatchSession} Session */

// The shared code opens the menus of the pages' buttons with this event.
window.addEventListener(OPEN_MOBILE_CONTEXT_MENU_EVENT, async event => {
  const { title, actions } = /** @type {CustomEvent} */ (event).detail
  const { registerMenu } = await import('../actions/menus.js')
  emit('menu', registerMenu({ title, actions: [], items: toValue(actions) }))
})

/** What each tab opens right now. @type {Map<string, Promise<unknown>>} */
const opening = new Map()

/**
 * Opens the page of a tab, one after the other, as the page that the tab has
 * may have to end first. Other tabs don't wait for that.
 * @param {import('./WatchSession.js').OpenInput} input
 * @returns {Promise<{ sessionId: string }>}
 */
export function openWatchPage(input) {
  const { tabId } = input
  const opened = Promise.resolve(opening.get(tabId)).then(() => openPage(input))
  const done = opened.catch(() => {}).then(() => { if (opening.get(tabId) === done) opening.delete(tabId) })
  opening.set(tabId, done)
  return opened
}

/** @param {import('./WatchSession.js').OpenInput} input */
async function openPage(input) {
  // Media of other sites loads with the first one.
  const Page = isWatchRoute(resolveRoute(input.route).fullPath) ? WatchSession : (await import('../media/MediaSession.js')).MediaSession
  const open = findTabSession(input.tabId)
  // Of the same kind, unlike an instance, as one extends the other
  if (open && !open.closing && Object.getPrototypeOf(open) === Page.prototype) {
    open.navigate({ ...input, detached: input.detached === true })
    open.setPresented(input.presented !== false, input.detached)
    return { sessionId: open.id }
  }
  // Closing also takes the tab out of the store, so the next page starts after it.
  if (open) await closeWatchPage(open).catch(error => console.error('Could not save the page that the tab left', error))
  // It loads like in a hidden tab, and then shows before its player asks whether to start.
  const session = new Page(input.openedInBackground ? { ...input, presented: false } : input)
  // Slices and events of the page can name it before it runs
  addSession(session)
  try {
    session.start()
    // Its page holds its media by now, which keeps the cleanup of watched downloads away from it
    startDownloads()
    if (input.openedInBackground) session.setPresented(input.presented !== false, input.detached)
  } catch (error) {
    removeSession(session)
    throw error
  }
  return { sessionId: session.id }
}

/** Ends a page once it has saved, also when it is asked to again. @param {Session} session */
export function closeWatchPage(session) {
  session.closing ??= session.close().finally(() => removeSession(session))
  return session.closing
}

/** Saves what every page has not written yet, before Android can end the app. */
export async function flushWatchPages() {
  await Promise.all(openSessions().map(session => session.flush()))
  await runAppExitTasks()
}

/** @param {Session} session @returns {any} */
function controller(session) {
  const vm = session.vm.value
  if (!vm) throw new Error('The Watch page closed')
  return vm
}

/** @param {Session} session @param {string} name @returns {any} */
function getPart(session, name) {
  const part = readPart(session, name)
  if (!part) throw new Error(`The page has no ${name} now`)
  return part
}

/** What the user does on the page. Everything else about it follows from these. */
export const pageActions = {
  /** Seeks, such as from a timestamp of the description. @param {Session} session @param {{ seconds: number }} input */
  seek: (session, { seconds }) => controller(session).changeTimestamp(seconds),
  /** @param {Session} session */
  skipNext: session => controller(session).handleSkipToNext(),
  /** @param {Session} session */
  skipPrevious: session => controller(session).handleSkipToPrev(),
  /** @param {Session} session */
  toggleAutoplay: session => controller(session).toggleAutoplay(),
  /** @param {Session} session */
  cancelCountdown: session => controller(session).abortAutoplayCountdown(),
  /** Plays the video of the countdown at once. @param {Session} session */
  playNextNow: session => controller(session).playNextVideoNow(),
  /** Plays the video of the Up Next prompt. @param {Session} session */
  playUpNext: session => controller(session).playUpNextVideo(),
  /** The user touched the app, so autoplay goes on. @param {Session} session */
  activity: session => controller(session).resetAutoplayInterruptionTimeout(),
  /** @param {Session} session */
  dismissRecoveryNotice(session) { controller(session).streamRecoveryNotice = null },

  /** @param {Session} session @param {{ format: 'dash' | 'legacy' | 'audio' }} input */
  setFormat: (session, { format }) => controller(session).handleFormatChange(format),
  /** @param {Session} session @param {{ engine: 'built-in' | 'yt-dlp' }} input */
  setEngine: (session, { engine }) => controller(session).handlePlaybackEngineChange(engine),
  /** @param {Session} session @param {{ downloadId: number }} input */
  useDownload: (session, { downloadId }) => controller(session).useLocalPlaybackSource(downloadId),
  /** @param {Session} session */
  useOnline: session => controller(session).useOnlinePlaybackSource(),
  /** An action of the error card. @param {Session} session @param {{ id: 'youTubeAccount' | 'cookies' | 'otherEngine' }} input */
  retry(session, { id }) {
    const vm = controller(session)
    if (id === 'youTubeAccount') return vm.retryWithYouTubeAccount()
    if (id === 'cookies') return vm.tryRestrictedPlaybackWithCookies()
    return vm.retryWithOtherPlaybackEngine()
  },
  /** Loads the page again. @param {Session} session */
  reload: session => controller(session).reloadViewAtPlaybackPosition(),
  /** @param {Session} session */
  retryConnection: session => controller(session).retryConnection(),
  /** @param {Session} session */
  toggleReminder: session => controller(session).toggleLiveReminder(),

  /** An action of the toolbar that needs no menu, or an entry of its submenu. @param {Session} session @param {{ id: string, choice?: string }} input */
  action(session, { id, choice }) {
    const vm = controller(session)
    if (id === 'quickBookmark') return vm.toggleCurrentVideoQuickBookmarked()
    const action = getPart(session, 'info').toolbarActions[id]
    if (!action) throw new Error(`The toolbar has no action ${id}`)
    return runToolbarAction(action, choice)
  },
  /** @param {Session} session @param {{ rating: 'LIKE' | 'DISLIKE' }} input */
  rate(session, { rating }) {
    const vm = controller(session)
    return rateVideo(vm.videoId, rating, vm.videoLikeCount, vm.useReturnYouTubeDislikes ? vm.videoDislikeCount : null)
  },
  /** Shows the creator's title instead of DeArrow's, or the reverse. @param {Session} session */
  toggleOriginalTitle(session) {
    const vm = controller(session)
    vm.showOriginalTitle = !vm.showOriginalTitle
  },
  /** @param {Session} session */
  toggleDescriptionTranslation: session => getPart(session, 'description').toggleTranslation(),
  /** @param {Session} session */
  copyDescription: session => getPart(session, 'description').copyDescription(),
  /** @param {Session} session @param {{ type: import('../../renderer/helpers/channel-preferences').ChannelPreferenceType }} input */
  saveChannelSetting: (session, { type }) => controller(session).saveChannelPreferenceManually(type),
  /** @param {Session} session @param {{ type: import('../../renderer/helpers/channel-preferences').ChannelPreferenceType }} input */
  forgetChannelSetting: (session, { type }) => removeChannelPreference(store, controller(session).channelId, type),

  /**
   * Opens a panel of the page, or closes the open one with null.
   * @param {Session} session
   * @param {{ panel: 'description' | 'comments' | 'transcript' | 'chat' | 'chapters' | 'playlist' | 'queue' | 'sponsorBlock' | 'save' | 'metadata' | null }} input
   */
  openPanel(session, { panel }) {
    const vm = controller(session)
    if (panel === null) {
      if (vm.mobilePanel === 'transcript') vm.closeTranscript()
      else if (vm.mobilePanel === 'sponsorBlock') vm.closeSidebarSponsorBlock()
      else if (vm.mobilePanel === 'chapters') vm.closeSidebarChapters()
      vm.closeShortsPhonePanel()
      return
    }
    if (vm.shortsPhonePanelsEnabled) vm.openShortsPhonePanel(panel)
    else if (panel === 'sponsorBlock') vm.toggleSponsorBlockInfo()
    else vm.openPhonePanel(panel)
  },
  /** Panels beside the video, on tablets. @param {Session} session @param {{ panel: 'transcript' | 'chat' | 'chapters' | 'sponsorBlock' | 'metadata' | 'comments' }} input */
  togglePanel(session, { panel }) {
    const vm = controller(session)
    if (panel === 'transcript') vm.toggleTranscript()
    else if (panel === 'chat') vm.toggleLiveChat()
    else if (panel === 'sponsorBlock') vm.toggleSponsorBlockInfo()
    else if (panel === 'metadata') vm.toggleShortsMetadata()
    else if (panel === 'comments') vm.toggleShortsComments()
    else vm.handleChaptersOverlayChange(!vm.showSidebarChapters)
  },
  /**
   * A panel beside the fullscreen video opened or closed. The page itself may
   * never have opened it, which is when its part of the page starts to run.
   * @param {Session} session @param {{ panel: string, open: boolean }} input
   */
  dockPanel(session, { panel, open }) {
    const vm = controller(session)
    if (panel === 'transcript' && open) vm.showTranscript = true
    else if (panel === 'transcript') vm.closeTranscript()
    else if (panel === 'chat' && open) vm.liveChatOpen = true
  },
  /** @param {Session} session */
  toggleTheater: session => controller(session).toggleTheatreMode(),
  /** @param {Session} session @param {{ index: number }} input */
  loopChapter: (session, { index }) => controller(session).$refs.player?.toggleChapterLoop(index),

  /** Starts the voice-over translation, cancels it, or turns it on and off. @param {Session} session */
  toggleVoiceOver: session => session.player.value?.voiceOver.toggle(),
  /** The app could not play the translated track. @param {Session} session */
  voiceOverFailed: session => session.player.value?.voiceOver.handlePlaybackError(),

  /** Raises the volume of the tab's videos, or of the channel's. @param {Session} session @param {{ value: number }} input from 1 to 2 */
  setVolumeBoost: (session, { value }) => session.player.value?.boost.updateVolumeBoost(value),

  /** Opens a neighboring Short. @param {Session} session @param {{ offset: 1 | -1 }} input */
  navigateShort: (session, { offset }) => controller(session).shortsNavigation.navigate(offset),

  /** Turns SponsorBlock's automatic skips off for this video. @param {Session} session @param {{ enabled: boolean }} input */
  setAutoSkip: (session, { enabled }) => controller(session).handleSponsorBlockAutoSkipToggle(enabled),
  /** @param {Session} session @param {{ whitelisted: boolean }} input */
  setChannelWhitelisted: (session, { whitelisted }) => controller(session).handleSponsorBlockChannelWhitelistToggle(whitelisted),

  /** Where the cast device is. @param {Session} session @param {{ active: boolean, state?: { currentTime: number, duration?: number, paused: boolean, buffering?: boolean } | null }} input */
  async cast(session, { active, state }) {
    const vm = controller(session)
    if (session.cast.casting !== active) {
      session.cast.casting = active
      await nextTick()
      vm.handleChromecastChange(active)
    }
    if (state) vm.handleChromecastState(state)
  },
  /** @param {Session} session @param {{ active: boolean }} input */
  castDlna: (session, { active }) => controller(session).handleDlnaChange(active),
}

/** Another token for the SABR session that plays, or null. @param {Session} session */
export async function mintSabrToken(session) {
  return await controller(session).sabrData?.mintPoToken?.() ?? null
}

/** The menu of the Download button: saved templates and one entry to choose. @param {Session} session */
export function downloadMenu(session) {
  if ('downloadMenu' in session) return /** @type {any} */ (session).downloadMenu()
  const vm = controller(session)
  return downloadTemplateMenuItems({
    target: () => ({ videoId: vm.videoId, title: vm.videoTitle, thumbnail: vm.thumbnail }),
    customize: () => session.notify('customizeDownload', { videoId: vm.videoId, title: vm.videoTitle, thumbnail: vm.thumbnail }),
    t: i18n.global.t,
    locale: i18n.global.locale,
  })
}
