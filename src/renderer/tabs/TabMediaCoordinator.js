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

// Android 12+ refuses to start a foreground service from the background,
// Android 16 also ignores audio focus requests from a background app without
// one, and Android 17 mutes its audio. A video that is still loading when the
// user locks the screen or leaves the app therefore needs the playback service
// from before, so the service stays, or starts early, until that video plays.
// The limit covers the longest autoplay countdown (60 seconds) and loading the video.
const SERVICE_HOLD_MS = 120_000
/**
 * `starting` tells a video that loads from one that ended, whose next video can open in another page.
 * @type {{ tabId: string, starting: boolean, state: object, timer: ReturnType<typeof setTimeout> } | null}
 */
let serviceHold = null

function releaseServiceHold() {
  if (!serviceHold) return false
  clearTimeout(serviceHold.timer)
  serviceHold = null
  return true
}

/**
 * @param {string} tabId
 * @param {boolean} starting
 * @param {object} state what the media controls show until the video plays
 */
function holdService(tabId, starting, state) {
  releaseServiceHold()
  serviceHold = {
    tabId,
    starting,
    state: { ...state, actionHandlers: {} },
    timer: setTimeout(() => {
      serviceHold = null
      applyOwner()
    }, SERVICE_HOLD_MS)
  }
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

  const hold = serviceHold
  updateAndroidMediaSession(getAndroidState({
    playbackState: owner?.playbackState,
    metadata: owner?.metadata,
    positionState: owner?.positionState,
    actionHandlers,
  }), () => {
    // Without the service, a video that loads must wait for the app to come back.
    // A newer hold of the same tab that sent the same state has no answer of its own.
    if (hold && serviceHold?.tabId === hold.tabId) releaseServiceHold()
  })
}

/** @param {object} state the owner's state, which the media controls show unless the service is held for another video */
function getAndroidState(state) {
  if (!serviceHold || state.playbackState === 'playing') return state
  if (!serviceHold.starting) return state.playbackState === 'paused' ? state : serviceHold.state
  return { ...serviceHold.state, actionHandlers: getActionHandlers(mediaByTabId.get(serviceHold.tabId)) }
}

/** The tab that the media controls act on. A video that starts takes them over from a paused one in another tab. */
function getControlledTabId() {
  return serviceHold?.starting && mediaByTabId.get(ownerTabId)?.playbackState !== 'playing' ? serviceHold.tabId : ownerTabId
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
  dispatchAction(action, details = {}, tabId = getControlledTabId()) {
    if (!MEDIA_SESSION_ACTIONS.includes(action)) {
      return
    }

    const handler = getActionHandlers(mediaByTabId.get(tabId))[action]
    // Dismissing the notification of an ended video also ends its handoff.
    if (action === 'stop' && releaseServiceHold() && typeof handler !== 'function') applyOwner()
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
      entry.playbackState !== 'none' && serviceHold?.tabId !== tabId) {
      holdService(tabId, false, { playbackState: 'paused', metadata: entry.metadata, positionState: entry.positionState })
    }
    this.setPlaybackState(tabId, 'none')
  },

  /**
   * Runs Android's playback service for a video that plays once it has loaded,
   * until it plays or {@link releasePlaybackStart} reports that it won't.
   * @param {string} tabId
   * @param {{ title: string, artist: string, artwork: { src: string }[] } | null} [metadata]
   *   the video, or null to keep showing the one it replaces until its page sets its own
   */
  holdPlaybackStart(tabId, metadata = null) {
    if (!process.env.IS_ANDROID) return
    pauseOtherAndroidTabs(tabId)
    const replaced = metadata ? null : mediaByTabId.get(tabId)
    const held = serviceHold?.starting && serviceHold.tabId === tabId ? serviceHold.state.metadata : null
    holdService(tabId, true, {
      playbackState: 'playing',
      // The page of the replaced video can be gone already, along with its metadata.
      metadata: metadata ?? held ?? replaced?.metadata ?? serviceHold?.state.metadata ?? { title: 'OpenTubeX' },
      positionState: replaced?.positionState
    })
    applyOwner()
  },

  /**
   * Whether Android runs the playback service for the next video of this tab.
   * @param {string} tabId
   */
  holdsPlaybackService(tabId) {
    return serviceHold?.tabId === tabId
  },

  /** @param {string} tabId */
  releaseEndedPlayback(tabId) {
    if (serviceHold?.tabId === tabId && releaseServiceHold()) applyOwner()
  },

  /**
   * Leaves the service that a video which ended in this tab holds for the next one.
   * @param {string} tabId
   */
  releasePlaybackStart(tabId) {
    if (serviceHold?.starting) this.releaseEndedPlayback(tabId)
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
    if (playbackState === 'playing') releaseServiceHold()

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
    if (metadata != null && serviceHold?.starting && serviceHold.tabId === tabId) serviceHold.state.metadata = entry.metadata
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
      // A playing video that is about to be replaced keeps the next one's hold.
      if (playbackStarted) {
        pauseOtherAndroidTabs(tabId)
        releaseServiceHold()
      }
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
    if (serviceHold?.tabId === tabId) releaseServiceHold()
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
