import {
  ANDROID_MEDIA_SESSION_ACTIONS,
  updateAndroidMediaSession,
} from '../helpers/androidMediaSession.js'
import { shallowReactive } from 'vue'
import { keepTabLoaded } from './TabResidency.js'

const MEDIA_SESSION_ACTIONS = [
  ...ANDROID_MEDIA_SESSION_ACTIONS,
  'enterpictureinpicture'
]

const mediaByTabId = new Map()
// A reactive copy of each tab's playback state lets tab strips show it.
/** @type {Map<string, string>} */
const playbackStateByTabId = shallowReactive(new Map())
let presentedTabId = null
let ownerTabId = null
let pictureInPictureTabId = null
let miniPlayerTabId = null
let playSequence = 0
let powerSaveBlocked = false
/**
 * Tabs whose media plays without the user, such as a live stream the app plays
 * on its own. They neither take the media keys nor keep the display awake.
 * @type {Set<string>}
 */
const unattendedTabIds = new Set()

// Android 12+ refuses to start a foreground service from the background, and
// Android 16 also ignores audio focus requests from a background app without
// one. Clearing the playback service when a video ends would leave the next
// queued, playlist or autoplay video unable to play while the screen is
// locked, so the service stays paused until the next video plays. The limit
// covers the longest autoplay countdown (60 seconds) and loading the video.
const ENDED_HANDOFF_MS = 120_000
/** @type {{ tabId: string, state: object, timer: ReturnType<typeof setTimeout> } | null} */
let endedHandoff = null

function releaseEndedHandoff() {
  if (!endedHandoff) return false
  clearTimeout(endedHandoff.timer)
  endedHandoff = null
  return true
}

/**
 * @param {string | null | undefined} tabId
 * @param {boolean} [create] whether an unknown tab gets an entry. Calls that
 *   only clear state pass false, so a tab torn down by the tab shell cannot be
 *   re-registered by its own children unmounting afterwards.
 */
function getEntry(tabId, create = true) {
  if (!tabId) {
    return null
  }

  let entry = mediaByTabId.get(tabId)
  if (!entry && create) {
    entry = {
      playbackState: 'none',
      lastPlayedAt: 0,
      metadata: null,
      metadataSources: new Map(),
      positionState: null,
      actionHandlerSources: new Map()
    }
    mediaByTabId.set(tabId, entry)
  }
  return entry
}

function chooseOwner() {
  const presented = mediaByTabId.get(presentedTabId)
  const miniPlayer = mediaByTabId.get(miniPlayerTabId)
  if (process.env.IS_CAPACITOR && presented?.playbackState === 'playing' &&
    presented.lastPlayedAt > (miniPlayer?.lastPlayedAt ?? 0)) {
    return presentedTabId
  }

  if (process.env.IS_CAPACITOR && miniPlayerTabId && mediaByTabId.has(miniPlayerTabId)) {
    return miniPlayerTabId
  }

  if (pictureInPictureTabId && mediaByTabId.has(pictureInPictureTabId)) {
    return pictureInPictureTabId
  }

  if (presented?.playbackState === 'playing') {
    return presentedTabId
  }

  let candidateId = null
  let candidateSequence = -1
  for (const [tabId, entry] of mediaByTabId) {
    if (entry.playbackState === 'playing' && entry.lastPlayedAt > candidateSequence && !unattendedTabIds.has(tabId)) {
      candidateId = tabId
      candidateSequence = entry.lastPlayedAt
    }
  }

  if (candidateId) {
    return candidateId
  }

  if (presented?.metadata) {
    return presentedTabId
  }

  return ownerTabId && mediaByTabId.has(ownerTabId) && !unattendedTabIds.has(ownerTabId) ? ownerTabId : null
}

function updatePlaybackState(tabId, entry, playbackState) {
  entry.playbackState = playbackState
  if (playbackStateByTabId.get(tabId) !== playbackState) playbackStateByTabId.set(tabId, playbackState)
}

function getActionHandlers(entry) {
  const handlers = {}
  for (const sourceHandlers of entry?.actionHandlerSources.values() ?? []) {
    Object.assign(handlers, sourceHandlers)
  }
  return handlers
}

function pauseOtherAndroidTabs(tabId) {
  if (!process.env.IS_CAPACITOR) return
  for (const [otherId, other] of mediaByTabId) {
    if (otherId !== tabId && other.playbackState === 'playing') {
      getActionHandlers(other).pause?.()
    }
  }
}

function applyPositionState(owner, actionHandlers = getActionHandlers(owner)) {
  if ('mediaSession' in navigator) {
    try {
      if (owner?.positionState) {
        navigator.mediaSession.setPositionState(owner.positionState)
      } else {
        navigator.mediaSession.setPositionState()
      }
    } catch {
      // Position state is optional and unsupported in some Chromium versions.
    }
  }

  const state = {
    playbackState: owner?.playbackState,
    metadata: owner?.metadata,
    positionState: owner?.positionState,
    actionHandlers,
  }
  updateAndroidMediaSession(endedHandoff && !['playing', 'paused'].includes(state.playbackState)
    ? endedHandoff.state
    : state)
}

function applyOwner(playbackStartedTabId = null) {
  ownerTabId = chooseOwner()
  const owner = mediaByTabId.get(ownerTabId)
  const actionHandlers = getActionHandlers(owner)

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = owner?.playbackState ?? 'none'
    navigator.mediaSession.metadata = owner?.metadata ?? null

    for (const action of MEDIA_SESSION_ACTIONS) {
      try {
        navigator.mediaSession.setActionHandler(action, actionHandlers[action] ?? null)
      } catch {
        // The action is not supported on this platform.
      }
    }
  }
  applyPositionState(owner, actionHandlers)

  globalThis.window?.ftElectron?.tabs?.setMediaSessionState?.({
    playbackState: owner?.playbackState ?? 'none',
    playbackStarted: ownerTabId === playbackStartedTabId && owner?.playbackState === 'playing',
    hasMetadata: owner?.metadata != null,
    actions: Object.keys(actionHandlers)
      .filter(action => typeof actionHandlers[action] === 'function')
  })
}

function applyPowerSaveState() {
  if (!process.env.IS_ELECTRON) {
    return
  }

  const shouldBlock = Array.from(mediaByTabId)
    .some(([tabId, entry]) => entry.playbackState === 'playing' && !unattendedTabIds.has(tabId))
  if (shouldBlock === powerSaveBlocked) {
    return
  }

  powerSaveBlocked = shouldBlock
  if (shouldBlock) {
    window.ftElectron?.startPowerSaveBlocker?.()
  } else {
    window.ftElectron?.stopPowerSaveBlocker?.()
  }
}

export const tabMediaCoordinator = {
  dispatchAction(action, details = {}, tabId = ownerTabId) {
    if (!MEDIA_SESSION_ACTIONS.includes(action)) {
      return
    }

    const handler = getActionHandlers(mediaByTabId.get(tabId))[action]
    // Dismissing the notification of an ended video also ends its handoff.
    if (action === 'stop' && releaseEndedHandoff() && typeof handler !== 'function') applyOwner()
    if (typeof handler === 'function') {
      handler(details)
    }
  },

  /**
   * Reports that a tab's video ended. Android keeps its playback service until
   * that tab plays again or {@link releaseEndedPlayback} reports that nothing follows.
   * @param {string} tabId
   */
  endPlayback(tabId) {
    const entry = mediaByTabId.get(tabId)
    // Repeated reports of the same end keep the original deadline.
    if (process.env.IS_ANDROID && entry && ownerTabId === tabId &&
      entry.playbackState !== 'none' && endedHandoff?.tabId !== tabId) {
      const state = { playbackState: 'paused', metadata: entry.metadata, positionState: entry.positionState, actionHandlers: {} }
      releaseEndedHandoff()
      endedHandoff = {
        tabId,
        state,
        timer: setTimeout(() => {
          endedHandoff = null
          applyOwner()
        }, ENDED_HANDOFF_MS)
      }
    }
    this.setPlaybackState(tabId, 'none')
  },

  /**
   * Whether Android still runs the playback service for a video that ended in this tab.
   * @param {string} tabId
   */
  holdsEndedPlayback(tabId) {
    return endedHandoff?.tabId === tabId
  },

  /** @param {string} tabId */
  releaseEndedPlayback(tabId) {
    if (endedHandoff?.tabId === tabId && releaseEndedHandoff()) applyOwner()
  },

  /**
   * Pauses every tab's media. Tabs that are not playing get a pending pause,
   * which stops only media that would start on its own, such as after a
   * format switch or before autoplay, and leaves media the user paused alone.
   */
  pauseAll() {
    for (const entry of mediaByTabId.values()) {
      const pause = getActionHandlers(entry).pause
      if (typeof pause === 'function') pause(entry.playbackState === 'playing' ? {} : { pending: true })
    }
  },

  /**
   * @param {string} tabId
   * @param {boolean} unattended whether the tab's media plays without the user, see `unattendedTabIds`
   */
  setUnattended(tabId, unattended) {
    if (unattended === unattendedTabIds.has(tabId)) return
    if (unattended) unattendedTabIds.add(tabId)
    else unattendedTabIds.delete(tabId)
    applyOwner()
    applyPowerSaveState()
  },

  setPresented(tabId) {
    presentedTabId = tabId
    applyOwner()
  },

  setMiniPlayer(tabId, active) {
    if (active) {
      if (!mediaByTabId.has(tabId)) return
      keepTabLoaded(miniPlayerTabId, 'miniPlayer', false)
      miniPlayerTabId = tabId
    } else if (miniPlayerTabId === tabId) {
      miniPlayerTabId = null
    }
    keepTabLoaded(tabId, 'miniPlayer', active && miniPlayerTabId === tabId)
    applyOwner()
  },

  setPictureInPicture(tabId, active) {
    if (active) {
      if (!mediaByTabId.has(tabId)) {
        return
      }
      keepTabLoaded(pictureInPictureTabId, 'pictureInPicture', false)
      pictureInPictureTabId = tabId
    } else if (pictureInPictureTabId === tabId) {
      pictureInPictureTabId = null
    }
    keepTabLoaded(tabId, 'pictureInPicture', active && pictureInPictureTabId === tabId)
    applyOwner()
  },

  setPlaybackState(tabId, playbackState) {
    const entry = getEntry(tabId, playbackState !== 'none')
    if (!entry) {
      return
    }

    if (playbackState === 'playing' && entry.playbackState !== 'playing') pauseOtherAndroidTabs(tabId)
    if (playbackState === 'playing') releaseEndedHandoff()

    updatePlaybackState(tabId, entry, playbackState)
    if (playbackState === 'playing') {
      entry.lastPlayedAt = ++playSequence
    }
    applyOwner(playbackState === 'playing' ? tabId : null)
    applyPowerSaveState()
  },

  setMetadata(tabId, metadata, source = 'default') {
    const entry = getEntry(tabId, metadata != null)
    if (!entry) {
      return
    }
    if (!presentedTabId && metadata != null) {
      presentedTabId = tabId
    }

    // A tab can show another page's media next to its retained mini player.
    // The page that registered last wins, and clearing it restores the other.
    if (metadata != null) {
      entry.metadataSources.set(source, metadata)
    } else {
      entry.metadataSources.delete(source)
    }
    entry.metadata = Array.from(entry.metadataSources.values()).at(-1) ?? null
    applyOwner()
  },

  setPositionState(tabId, positionState, playbackState = null) {
    const entry = getEntry(tabId, positionState != null || (playbackState != null && playbackState !== 'none'))
    if (!entry) {
      return
    }

    const playbackStarted = playbackState === 'playing' && entry.playbackState !== 'playing'
    const playbackChanged = playbackState !== null && entry.playbackState !== playbackState
    if (playbackState !== null) {
      if (playbackStarted) pauseOtherAndroidTabs(tabId)
      if (playbackState === 'playing') releaseEndedHandoff()
      updatePlaybackState(tabId, entry, playbackState)
      if (playbackStarted) entry.lastPlayedAt = ++playSequence
    }
    entry.positionState = positionState
    // A running video emits frequent clock updates. Position changes do not
    // change ownership, metadata, action handlers or the desktop media menu.
    if (ownerTabId === tabId && !playbackChanged) {
      applyPositionState(entry)
    } else if (ownerTabId === tabId || presentedTabId === tabId) {
      applyOwner(playbackStarted ? tabId : null)
    }
    if (playbackChanged) applyPowerSaveState()
  },

  setActionHandlers(tabId, source, actionHandlers) {
    if (actionHandlers == null && source && typeof source === 'object') {
      actionHandlers = source
      source = 'default'
    }

    const entry = getEntry(tabId, actionHandlers != null && Object.keys(actionHandlers).length > 0)
    if (!entry) {
      return
    }

    if (typeof source !== 'string' || source.length === 0) {
      return
    }

    if (actionHandlers && Object.keys(actionHandlers).length > 0) {
      entry.actionHandlerSources.set(source, actionHandlers)
    } else {
      entry.actionHandlerSources.delete(source)
    }
    applyOwner()
  },

  isRegistered(tabId) {
    return mediaByTabId.has(tabId)
  },

  isPlaying(tabId) {
    return mediaByTabId.get(tabId)?.playbackState === 'playing'
  },

  /**
   * Reactive playback state of a tab's media.
   * @param {string} tabId
   * @returns {string}
   */
  getPlaybackState(tabId) {
    return playbackStateByTabId.get(tabId) ?? 'none'
  },

  /**
   * Pauses a tab's playing media, or resumes its paused media.
   * @param {string} tabId
   */
  togglePlayback(tabId) {
    const playbackState = mediaByTabId.get(tabId)?.playbackState
    if (playbackState === 'playing') {
      this.dispatchAction('pause', {}, tabId)
    } else if (playbackState === 'paused') {
      // The viewer asked for this tab to play, even though it is hidden.
      this.dispatchAction('play', { allowBackground: true }, tabId)
    }
  },

  unregister(tabId) {
    mediaByTabId.delete(tabId)
    unattendedTabIds.delete(tabId)
    playbackStateByTabId.delete(tabId)
    if (endedHandoff?.tabId === tabId) releaseEndedHandoff()
    if (pictureInPictureTabId === tabId) {
      pictureInPictureTabId = null
      keepTabLoaded(tabId, 'pictureInPicture', false)
    }
    if (miniPlayerTabId === tabId) {
      miniPlayerTabId = null
      keepTabLoaded(tabId, 'miniPlayer', false)
    }
    if (ownerTabId === tabId) {
      ownerTabId = null
    }
    if (presentedTabId === tabId) {
      presentedTabId = null
    }
    applyOwner()
    applyPowerSaveState()
  }
}

globalThis.window?.ftElectron?.tabs?.onMediaSessionAction?.((action, details) => {
  tabMediaCoordinator.dispatchAction(action, details)
})

export default tabMediaCoordinator
