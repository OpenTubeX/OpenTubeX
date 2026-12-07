import { BREAK_RESET_GAP_MS, localDateKey } from '../../helpers/digitalWellbeing.js'
import { generateRandomUniqueId } from '../../helpers/playlists.js'

const STORAGE_KEY = 'OpenTubeX/digitalWellbeing'

/** @typedef {'watch' | 'shorts'} LimitKind */
/** @typedef {LimitKind | 'break' | 'bedtime'} WellbeingPrompt */
/**
 * A limit that stops playback from starting. `seconds`, the time the playback
 * still needs, marks a video that would run past a limit that is not reached yet.
 * @typedef {{ kind: LimitKind, seconds?: number }} PlaybackBlock
 */

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}
  } catch {
    return {}
  }
}

/**
 * The time one window played today. `seq` grows with each change, so a window
 * keeps the newest counts it hears of, whatever order messages arrive in.
 * @typedef {{ seq: number, unrecordedSeconds: number, shortsSeconds: number, unrecordedShortsSeconds: number }} WindowTime
 */

/**
 * @param {number} seq
 * @param {number} [shortsSeconds]
 * @returns {WindowTime}
 */
function createWindowTime(seq, shortsSeconds = 0) {
  return { seq, unrecordedSeconds: 0, shortsSeconds, unrecordedShortsSeconds: 0 }
}

/**
 * @param {Record<string, any>} saved
 * @returns {Record<string, WindowTime>}
 */
function loadSavedWindows(saved) {
  // Versions before 0.38 saved one total
  if (Number.isFinite(saved.shortsSeconds)) return { earlier: createWindowTime(0, saved.shortsSeconds) }
  // Saved time lacks the unrecorded time, so any count from an open window replaces it
  return Object.fromEntries(Object.entries(saved.windows ?? {})
    .filter(([, seconds]) => Number.isFinite(seconds))
    .map(([id, seconds]) => [id, createWindowTime(0, seconds)]))
}

/**
 * The day's totals over its windows.
 * @param {ReturnType<typeof createDay>} day
 */
function sumWindows(day) {
  const times = Object.values(day.windows)
  // Time that watch statistics did not record, kept only in memory.
  day.unrecordedSeconds = times.reduce((sum, time) => sum + time.unrecordedSeconds, 0)
  day.shortsSeconds = times.reduce((sum, time) => sum + time.shortsSeconds, 0)
  // Never saved, so Shorts watched without statistics stay private.
  day.unrecordedShortsSeconds = times.reduce((sum, time) => sum + time.unrecordedShortsSeconds, 0)
}

/**
 * @param {string} date
 * @param {Record<string, any>} saved
 */
function createDay(date, saved = {}) {
  const sameDay = saved.date === date
  const day = {
    date,
    /** @type {Record<string, WindowTime>} the time each window played, by window ID */
    windows: sameDay ? loadSavedWindows(saved) : {},
    unrecordedSeconds: 0,
    shortsSeconds: 0,
    unrecordedShortsSeconds: 0,
    extraSeconds: {
      watch: sameDay ? saved.extraSeconds?.watch ?? 0 : 0,
      shorts: sameDay ? saved.extraSeconds?.shorts ?? 0 : 0,
    },
    ignored: {
      watch: sameDay && saved.ignored?.watch === true,
      shorts: sameDay && saved.ignored?.shorts === true,
    },
  }
  sumWindows(day)
  return day
}

const saved = loadSaved()

const state = {
  // Identifies this window's time to the other windows. Plain http:// addresses lack
  // crypto.randomUUID, and failing here would hide the startup error that explains them.
  windowId: generateRandomUniqueId(),
  // When the watch statistics were last cleared, from the reset marker that every window
  // shares, so windows can tell time from before a clear without comparing their clocks
  resetAt: Number.isFinite(saved.resetAt) ? saved.resetAt : 0,
  day: createDay(localDateKey(Date.now()), saved),
  bedtimeDismissedNight: typeof saved.bedtimeDismissedNight === 'string' ? saved.bedtimeDismissedNight : null,
  // A skipped night also lets autoplay continue.
  bedtimeSkippedNight: typeof saved.bedtimeSkippedNight === 'string' ? saved.bedtimeSkippedNight : null,
  bedtimeSnoozedUntil: 0,
  // Played seconds since the last break reminder or a long pause.
  sessionSeconds: 0,
  lastPlaybackAt: 0,
  // Playback reports time only every few seconds, so starting it marks playback as active right away.
  lastPlayAt: 0,
  /** @type {{ id: number, shortsOnly: boolean } | null} */
  pauseRequest: null,
  /** @type {WellbeingPrompt | null} */
  prompt: null,
  // The time the video the limit prompt is about still needs, when it would run past the limit
  /** @type {number | null} */
  promptSeconds: null,
  status: {
    /** @type {'off' | 'ok' | 'warning' | 'reached'} */
    watch: 'off',
    /** @type {'off' | 'ok' | 'warning' | 'reached'} */
    shorts: 'off',
    // Seconds left before each limit is reached, null while it is off
    /** @type {{ watch: number | null, shorts: number | null }} */
    remaining: { watch: null, shorts: null },
    // Bedtime that the user has not skipped tonight
    bedtime: false,
    // Bedtime started during a video that the reminder waits for.
    bedtimeWaiting: false,
  },
}

/**
 * @param {typeof state} state
 */
function persist(state) {
  const { date, windows, extraSeconds, ignored } = state.day
  // A window that has not applied a clear yet, such as one that is closing, would bring back its time
  if (loadSaved().resetAt > state.resetAt) return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      date,
      // Saved by window, so a window that opens later does not count an open window's time twice.
      // Shorts watched without statistics stay private.
      windows: Object.fromEntries(Object.entries(windows)
        .map(([id, time]) => [id, time.shortsSeconds - time.unrecordedShortsSeconds])
        .filter(([, seconds]) => seconds > 0)),
      extraSeconds,
      ignored,
      resetAt: state.resetAt,
      bedtimeDismissedNight: state.bedtimeDismissedNight,
      bedtimeSkippedNight: state.bedtimeSkippedNight,
    }))
  } catch (error) {
    console.error('Failed to save digital wellbeing state', error)
  }
}

/**
 * Counts time this window played toward the day's limits.
 * @param {typeof state} state
 * @param {{ date: string, seconds: number, isShort: boolean, recorded: boolean }} playback
 */
function addDayPlayback(state, { date, seconds, isShort, recorded }) {
  // Time flushed after midnight can still belong to the previous day.
  if (date > state.day.date) state.day = createDay(date)
  if (date !== state.day.date) return
  const time = state.day.windows[state.windowId] ??= createWindowTime(0)
  time.seq++
  if (!recorded) time.unrecordedSeconds += seconds
  if (isShort) time.shortsSeconds += seconds
  if (isShort && !recorded) time.unrecordedShortsSeconds += seconds
  sumWindows(state.day)
}

/**
 * Drops the day's time for a watch statistics clear.
 * @param {typeof state} state
 * @param {number} resetAt
 */
function clearDayTime(state, resetAt) {
  state.resetAt = resetAt
  state.day.windows = {}
  sumWindows(state.day)
}

/**
 * Takes the newer time of each window that another window shares, so time
 * that a reply and a later message both hold counts once.
 * @param {typeof state} state
 * @param {Pick<ReturnType<typeof createDay>, 'date' | 'windows'> & Partial<ReturnType<typeof createDay>> & { resetAt: number }} day
 */
function joinWellbeingDay(state, day) {
  if (day.date > state.day.date) state.day = createDay(day.date)
  if (day.date !== state.day.date) return
  // A window that missed a clear, or has not seen it yet, applies it now. Time from
  // before this window's clear, such as a closing window's last report, no longer counts.
  if (day.resetAt > state.resetAt) clearDayTime(state, day.resetAt)
  for (const [id, time] of day.resetAt === state.resetAt ? Object.entries(day.windows) : []) {
    // This window's own time is always current
    if (id !== state.windowId && !(time.seq <= state.day.windows[id]?.seq)) state.day.windows[id] = { ...time }
  }
  sumWindows(state.day)
  for (const kind of day.extraSeconds ? ['watch', 'shorts'] : []) {
    state.day.extraSeconds[kind] = Math.max(state.day.extraSeconds[kind], day.extraSeconds[kind])
    state.day.ignored[kind] ||= day.ignored[kind]
  }
}

// The limits count playback in every window, so windows share these changes.
// The break reminder counts each window's own session.
const SHARED_MUTATIONS = new Set(['extendWellbeingLimit', 'setWellbeingBedtimeDismissed', 'setWellbeingBedtimeSkipped'])
// Changes to this window's time, which it shares as its current counts
const TIME_MUTATIONS = new Set(['addWellbeingPlayback', 'clearWellbeingTime'])

/**
 * Store plugin that shares the limits' day and the bedtime dismissal or skip with the
 * other windows. Time that watch statistics do not record stays in memory, so
 * the windows tell each other instead of saving it, and a new window asks the
 * open ones for their day.
 * @param {import('vuex').Store<any>} store
 * @param {BroadcastChannel | null} [channel]
 */
export function shareWellbeingAcrossWindows(store, channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('opentubex-digital-wellbeing')) {
  if (!channel) return
  const { windowId } = store.state.wellbeing
  // The state is reactive, which messages cannot clone
  const clone = value => JSON.parse(JSON.stringify(value))
  store.subscribe(({ type, payload }, { wellbeing: { day, resetAt } }) => {
    if (TIME_MUTATIONS.has(type)) {
      const time = day.windows[windowId]
      channel.postMessage({ type: 'wellbeingDay', payload: { date: day.date, resetAt, windows: time ? { [windowId]: clone(time) } : {} } })
    }
    if (SHARED_MUTATIONS.has(type)) channel.postMessage({ type, payload, date: day.date })
  })
  channel.addEventListener('message', ({ data }) => {
    if (data?.type === 'requestWellbeingDay') {
      const { day, resetAt } = store.state.wellbeing
      channel.postMessage({ type: 'wellbeingDay', to: data.id, payload: { ...clone(day), resetAt } })
      return
    }
    // Replies go to the window that asked
    if (data?.to != null && data.to !== windowId) return
    store.commit('applySharedWellbeingChange', data)
    // Another window may have saved its time before it counted this change
    persist(store.state.wellbeing)
  })
  channel.postMessage({ type: 'requestWellbeingDay', id: windowId })
}

function recordsWatchStats(rootGetters) {
  return rootGetters.getRememberHistory && rootGetters.getEnableWatchStats
}

const getters = {
  getWellbeing(state) {
    return state
  },

  getWellbeingPauseRequest(state) {
    return state.pauseRequest
  },

  /**
   * The limit that stops playback from starting, if any. With the `fit` action,
   * playback that would run past a limit does not start either.
   * @returns {(isShort: boolean, seconds?: number | null) => PlaybackBlock | null}
   *   `seconds` is the time the playback still needs, null when it has no end, as live streams
   */
  getWellbeingPlaybackBlock(state, _getters, _rootState, rootGetters) {
    return (isShort, seconds = null) => {
      const action = rootGetters.getDailyLimitAction
      if (action !== 'pause' && action !== 'fit') return null
      /** @type {LimitKind[]} */
      const kinds = isShort ? ['watch', 'shorts'] : ['watch']
      const reached = kinds.find(kind => state.status[kind] === 'reached')
      if (reached) return { kind: reached }
      if (action !== 'fit' || seconds == null) return null
      const tooLong = kinds.find(kind => state.status.remaining[kind] !== null && seconds > state.status.remaining[kind])
      return tooLong ? { kind: tooLong, seconds } : null
    }
  },

  getWellbeingStopsAutoplay(state, _getters, _rootState, rootGetters) {
    return rootGetters.getStopAutoplayAtBedtimeAndLimit && (state.status.bedtime || state.status.watch === 'reached')
  },

  getWellbeingBedtimeWaiting(state) {
    return state.status.bedtimeWaiting
  },
}

const actions = {
  /**
   * Counts played time for the limits and records it in the watch statistics when they are enabled.
   * Incognito tabs count towards the limits without adding to the statistics.
   * Resolves to `false` when the statistics failed to save, so the caller can retry with `retry` set.
   * Zero seconds only mark the source's video as completed in the statistics.
   * @param {{ date: string, seconds: number, isShort: boolean, incognito?: boolean, retry?: boolean, source?: import('../../helpers/watchStatsChannels').WatchTimeSource | null }} payload
   */
  recordPlaybackTime({ commit, dispatch, state, rootGetters }, { date, seconds, isShort, incognito = false, retry = false, source = null }) {
    if (!Number.isFinite(seconds) || seconds < 0 || (seconds === 0 && !source?.completed)) return

    const recorded = !incognito && recordsWatchStats(rootGetters)
    // A retry only writes the statistics again; the limits counted this time when it was played.
    if (!retry && seconds > 0) {
      commit('addWellbeingPlayback', { date, seconds, isShort, recorded, now: Date.now() })
      if (isShort) persist(state)
    }
    return recorded ? dispatch('recordWatchTime', { date, seconds, source }) : undefined
  },

  /** @param {string} date */
  startWellbeingDay({ commit, state }, date) {
    if (state.day.date === date) return
    commit('replaceWellbeingDay', createDay(date))
    persist(state)
  },

  /** @param {{ kind: LimitKind, extraSeconds?: number, ignore?: boolean }} payload */
  extendWellbeingLimit({ commit, state }, payload) {
    commit('extendWellbeingLimit', payload)
    persist(state)
  },

  /** @param {string} night */
  dismissBedtime({ commit, state }, night) {
    commit('setWellbeingBedtimeDismissed', night)
    persist(state)
  },

  /** @param {string} night */
  skipBedtime({ commit, state }, night) {
    commit('setWellbeingBedtimeSkipped', night)
    persist(state)
  },

  /** @param {number} resetAt when the watch statistics were cleared */
  clearWellbeingTime({ commit, state }, resetAt) {
    commit('clearWellbeingTime', resetAt)
    commit('resetWellbeingSession')
    persist(state)
  },
}

const mutations = {
  addWellbeingPlayback(state, { date, seconds, isShort, recorded, now }) {
    if (now - state.lastPlaybackAt > BREAK_RESET_GAP_MS) state.sessionSeconds = 0
    state.sessionSeconds += seconds
    state.lastPlaybackAt = now
    addDayPlayback(state, { date, seconds, isShort, recorded })
  },

  /**
   * Applies a change another window made. The window that made it saved it.
   * @param {typeof state} state
   * @param {{ type: string, payload: any, date: string }} change
   */
  applySharedWellbeingChange(state, { type, payload, date }) {
    if (type === 'wellbeingDay') joinWellbeingDay(state, payload)
    else if (type === 'extendWellbeingLimit' && date === state.day.date) {
      // Allowances only grow during a day, so a late message cannot take one back
      state.day.extraSeconds[payload.kind] = Math.max(state.day.extraSeconds[payload.kind], payload.extraSeconds ?? 0)
      state.day.ignored[payload.kind] ||= payload.ignore === true
    } else if (type === 'setWellbeingBedtimeDismissed' && !(payload <= state.bedtimeDismissedNight)) {
      mutations.setWellbeingBedtimeDismissed(state, payload)
      // The reminder was dismissed in another window
      if (state.prompt === 'bedtime') state.prompt = null
    } else if (type === 'setWellbeingBedtimeSkipped' && !(payload <= state.bedtimeSkippedNight)) {
      mutations.setWellbeingBedtimeSkipped(state, payload)
      // The reminder was skipped in another window, unless the skip was for an earlier night
      if (state.prompt === 'bedtime' && state.bedtimeDismissedNight === payload) state.prompt = null
    }
  },

  replaceWellbeingDay(state, day) {
    state.day = day
  },

  /**
   * Every window clears the time when the watch statistics are cleared, unless
   * another window's message already brought this clear.
   * @param {typeof state} state
   * @param {number} resetAt
   */
  clearWellbeingTime(state, resetAt) {
    if (resetAt > state.resetAt) clearDayTime(state, resetAt)
  },

  extendWellbeingLimit(state, { kind, extraSeconds = 0, ignore = false }) {
    state.day.extraSeconds[kind] = extraSeconds
    state.day.ignored[kind] = ignore
  },

  setWellbeingBedtimeDismissed(state, night) {
    state.bedtimeDismissedNight = night
    state.bedtimeSnoozedUntil = 0
  },

  setWellbeingBedtimeSkipped(state, night) {
    // A late skip from another window must not replace a later night's dismissal
    if (!(night <= state.bedtimeDismissedNight)) mutations.setWellbeingBedtimeDismissed(state, night)
    state.bedtimeSkippedNight = night
  },

  snoozeWellbeingBedtime(state, until) {
    state.bedtimeSnoozedUntil = until
  },

  markWellbeingPlay(state, now) {
    state.lastPlayAt = now
  },

  resetWellbeingSession(state) {
    state.sessionSeconds = 0
  },

  /**
   * @param {typeof state} state
   * @param {{ shortsOnly?: boolean, untilEnd?: LimitKind }} [request] `untilEnd` lets playback
   *   that ends on its own finish, and the player that pauses shows the limit's prompt
   */
  requestWellbeingPause(state, { shortsOnly = false, untilEnd } = {}) {
    state.pauseRequest = { id: (state.pauseRequest?.id ?? 0) + 1, shortsOnly, untilEnd }
  },

  /**
   * @param {typeof state} state
   * @param {WellbeingPrompt | PlaybackBlock | null} prompt
   */
  showWellbeingPrompt(state, prompt) {
    if (prompt !== null && state.prompt !== null) return
    state.prompt = typeof prompt === 'object' ? prompt?.kind ?? null : prompt
    state.promptSeconds = typeof prompt === 'object' ? prompt?.seconds ?? null : null
  },

  updateWellbeingStatus(state, status) {
    state.status = status
  },
}

export default {
  state,
  getters,
  actions,
  mutations,
}
