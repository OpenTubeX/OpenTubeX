// @ts-check
// What the user does on the page for media of other sites.
import { removeChannelPreference } from '../../renderer/helpers/channel-preferences'
import store from '../../renderer/store/index'
import { runToolbarAction } from '../watch/views/toolbarAction.js'
import { readPart } from './mediaView.js'

/** @typedef {import('./MediaSession.js').MediaSession} MediaSession */
/** @typedef {import('./MediaSession.js').MediaPage} MediaPage */

/** @param {MediaSession} session @returns {MediaPage} */
function getPage(session) {
  const page = session.vm.value
  if (!page) throw new Error('The page closed')
  return page
}

/** Takes the place of the Watch page's actions, which the player and the media controls call. @type {Record<string, (session: MediaSession, input: any) => unknown>} */
export const playbackActions = {
  seek: (session, { seconds }) => getPage(session).seekTo(seconds),
  skipNext: session => getPage(session).skipToNext(),
  skipPrevious: session => getPage(session).skipToPrevious(),
  playUpNext: session => getPage(session).playNextQueuedItem(),
  // The page listens for clicks to tell whether somebody still watches.
  activity: () => { document.dispatchEvent(new MouseEvent('click')) },
  reload: session => getPage(session).retryMedia(getPage(session).mediaUrl),
  /** An action of the toolbar, see `pageActions` in watch/index.js. */
  action(session, { id, choice }) {
    const action = getPage(session).toolbarActions[id]
    if (!action) throw new Error(`The toolbar has no action ${id}`)
    return runToolbarAction(action, choice)
  },
  saveChannelSetting: (session, { type }) => getPage(session).saveChannelPreferenceManually(type),
  forgetChannelSetting: (session, { type }) => removeChannelPreference(store, getPage(session).channelPreferenceKey, type),
  /** Opens a sheet of the page, or closes the open one with null. */
  openPanel(session, { panel }) {
    const page = getPage(session)
    if (panel === null) {
      if (page.mobilePanel === 'transcript') page.closeTranscript()
      else if (page.mobilePanel === 'chapters') page.setChaptersOpen(false)
      page.mobilePanel = null
    } else if (panel === 'chapters') {
      page.setChaptersOpen(true)
    } else {
      if (panel === 'transcript') page.showTranscript = true
      if (panel === 'chat') page.chatOpen = true
      page.mobilePanel = panel
    }
  },
  /** Panels beside the media, on tablets. */
  togglePanel(session, { panel }) {
    const page = getPage(session)
    if (panel === 'transcript') page.toggleTranscript()
    else if (panel === 'chat') page.toggleChat()
    else if (panel === 'chapters') page.setChaptersOpen(!page.showChapters)
  },
  /** A panel beside the fullscreen media opened or closed, see `pageActions` in watch/index.js. */
  dockPanel(session, { panel, open }) {
    const page = getPage(session)
    if (panel === 'transcript' && open) page.showTranscript = true
    else if (panel === 'transcript') page.closeTranscript()
    else if (panel === 'chat' && open) {
      page.chatOpen = true
      page.nativePlayer.chatWanted.value = true
    }
  },
  toggleTheater: session => getPage(session).toggleTheatreMode(),
  setVolumeBoost: (session, { value }) => session.player.value?.boost.updateVolumeBoost(value),
  loopChapter: (session, { index }) => getPage(session).player?.toggleChapterLoop(index),
  toggleDescriptionTranslation: session => readPart(session, 'description')?.toggleTranslation(),
  copyDescription: session => readPart(session, 'description')?.copyDescription(),
}

/** @type {Record<string, (session: MediaSession, input: any) => unknown>} */
export const mediaActions = {
  /** Loads the media again after an error, or with the configured cookies. */
  retry(session, { useCookies }) {
    const page = getPage(session)
    page.retryMedia(page.mediaUrl, useCookies === true ? true : undefined)
  },
  /** Opens a file in place of one that is gone. */
  chooseFile: session => getPage(session).chooseLocalFileAgain(),
  /** Shows the card of a channel the stream streams together with in the chat, or its page without a chat. */
  openCollaborator(session, { id }) {
    const page = getPage(session)
    const collaborator = page.streamCollaborators.find((/** @type {any} */ candidate) => candidate.id === id)
    // The shared code reads what was pressed, to return the focus to it
    if (collaborator) return page.openStreamCollaborator(collaborator, { currentTarget: null })
  },
}
