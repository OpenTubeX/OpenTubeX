import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive } from 'vue'
import { hasReachedWatchedThreshold, isHistoryEntryWatched } from '../../src/history.js'
import { addAppExitTask, removeAppExitTask, runAppExitTasks, trackAppExitWrite } from '../../src/renderer/helpers/appExit.js'
import { createWatchTimeTracker } from '../../src/renderer/helpers/watchTimeTracker.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'
import { loadWatch } from '../helpers/watch.mjs'

let removedItemId = null
const { methods } = await loadWatch({
  getDataScope: () => null,
  hasReachedWatchedThreshold,
  isHistoryEntryWatched,
  trackAppExitWrite: write => write,
  isListedInPlaylist: (_playlistId, { playlistItemId }) => playlistItemId !== removedItemId,
})
const { _saveWatchProgress, addToHistory, lastViewedPlaylistUpdate, refreshHistoryMetadata, startPlaybackHistory, writeHistory } = methods

test('receiver buffering resets watched-time accounting without changing pause state', () => {
  let now = Date.now()
  const view = { isPlaybackPaused: methods.isPlaybackPaused, chromecastStatus: { paused: false, buffering: false } }
  const tracker = createWatchTimeTracker(
    () => !view.isPlaybackPaused() && !view.chromecastStatus?.buffering,
    async () => {},
    { now: () => now }
  )
  tracker.track()
  now += 1000
  tracker.track()
  assert.equal(tracker.pendingMilliseconds, 1000)
  view.chromecastStatus.buffering = true
  assert.equal(view.isPlaybackPaused(), false)
  for (let i = 0; i < 6; i++) {
    now += 1000
    tracker.track()
    assert.equal(tracker.lastTick, null)
    assert.equal(tracker.pendingMilliseconds, 1000)
  }
  view.chromecastStatus.buffering = false
  now += 1000
  tracker.track()
  assert.equal(tracker.pendingMilliseconds, 1000, 'Resuming does not count the stalled interval')
  now += 1000
  tracker.track()
  assert.equal(tracker.pendingMilliseconds, 2000)
  view.chromecastStatus.paused = true
  now += 1000
  tracker.track()
  assert.equal(tracker.pendingMilliseconds, 2000)
  assert.equal(tracker.lastTick, null)
})

test('watch time ignores delayed ticks and records pending seconds per day', async () => {
  let now = new Date(2026, 9, 20, 12).getTime()
  const recorded = []
  const tracker = createWatchTimeTracker(() => true, async (date, seconds) => { recorded.push([date, seconds]) }, { now: () => now })
  tracker.track()
  now += 6000
  tracker.track()
  assert.equal(tracker.pendingMilliseconds, 0, 'A suspended timer does not count as playback')
  for (let i = 0; i < 9; i++) {
    now += 1000
    tracker.track()
  }
  assert.deepEqual(recorded, [])
  now += 1000
  tracker.track()
  assert.deepEqual(recorded, [['2026-10-20', 10]], 'Ten seconds of playback flush automatically')
  now += 2500
  tracker.track()
  await tracker.flush()
  assert.deepEqual(recorded, [['2026-10-20', 10], ['2026-10-20', 2.5]])
  assert.equal(tracker.pendingMilliseconds, 0)
  assert.equal(tracker.lastTick, null)
})

test('failed watch-time writes stay pending and retry without counting the time again', async () => {
  let now = new Date(2026, 9, 20, 12).getTime()
  let fails = true
  const calls = []
  const tracker = createWatchTimeTracker(() => true, async (date, seconds, retry) => {
    calls.push([date, seconds, retry])
    return !fails
  }, { now: () => now })
  tracker.track()
  now += 3000
  tracker.track()
  await tracker.flush()
  assert.deepEqual(calls, [['2026-10-20', 3, false]])
  assert.equal(tracker.pendingMilliseconds, 3000, 'A failed write keeps its seconds')

  fails = false
  tracker.track()
  now += 2000
  tracker.track()
  await tracker.flush()
  assert.deepEqual(calls.slice(1), [['2026-10-20', 3, true], ['2026-10-20', 2, false]],
    'New time counts once and the failed batch is only written again')
  assert.equal(tracker.pendingMilliseconds, 0)

  fails = true
  tracker.track()
  now += 1000
  tracker.track()
  const write = tracker.flush()
  tracker.clear()
  await write
  assert.equal(tracker.pendingMilliseconds, 0, 'Time cleared during a failed write is not restored')
})

test('timestamp actions use the active receiver position and return to local playback', () => {
  const view = {
    getWatchedProgress: methods.getWatchedProgress,
    getTimestamp: methods.getTimestamp,
    isLoading: false,
    chromecastActive: true,
    chromecastStatus: { currentTime: 28.75 },
    $refs: { player: { hasLoaded: true, getCurrentTime: () => 5.5 } },
  }
  assert.equal(view.getWatchedProgress(), 28.75)
  assert.equal(view.getTimestamp(), 28)
  view.chromecastStatus = { currentTime: 0 }
  assert.equal(view.getTimestamp(), 0)
  view.chromecastActive = false
  view.chromecastStatus = null
  assert.equal(view.getWatchedProgress(), 5.5)
  assert.equal(view.getTimestamp(), 5)
  view.isLoading = true
  assert.equal(view.getTimestamp(), 0)
})

async function fixture(existing = true) {
  const element = Object.assign(new EventTarget(), {
    currentTime: 11 * 3600,
  })
  const hasPlaybackPosition = { value: false }
  const { handleSeeking } = await runPlayerComposables(['useMediaEvents'], {
    hasLoaded: { value: false },
    hasPlaybackPosition,
    playbackEnded: { value: false },
    shortsNavigationSuspended: { value: false },
    video: { value: element },
  })
  const player = {
    hasLoaded: false,
    get hasPlaybackPosition() { return hasPlaybackPosition.value },
    getCurrentTime: () => element.currentTime,
  }
  element.addEventListener('seeking', handleSeeking)
  const history = existing ? { watchProgress: 11 * 3600 } : {}
  const view = {
    canSaveWatchProgress: true,
    isCurrentlyPresented: () => true,
    isPlaybackPresented() { return this.isCurrentlyPresented() || player.presentedOutsideTab === true },
    hasBeenPresented: true,
    $refs: { player },
    isLoading: false,
    videoId: 'D8P-16SMdlg',
    watchedMarkPendingVideoIds: new Set(),
    historyEntryExists: existing,
    historyEntry: existing ? history : undefined,
    videoTitle: 'Long video',
    channelName: 'Channel',
    channelId: 'channel',
    videoLengthSeconds: 52991,
    addToHistory,
    writeHistory,
    $store: { state: { history: { historyDeferred: false } } },
    updateHistory: payload => Object.assign(history, payload),
    updateWatchProgress: payload => Object.assign(history, payload),
  }
  return { element, player, history, view, save: () => _saveWatchProgress.call(view) }
}

test('saves a seek to 0 before the player finishes loading', async () => {
  const f = await fixture()
  f.element.currentTime = 0
  f.element.dispatchEvent(new Event('seeking'))
  assert.equal(f.element.currentTime, 0)
  assert.equal(f.player.hasLoaded, false)
  f.save()
  assert.equal(f.history.watchProgress, 0)
})

test('leaving before any playback position is established preserves saved progress', async () => {
  const f = await fixture()
  f.save()
  assert.equal(f.history.watchProgress, 11 * 3600)
  f.player.hasLoaded = true
  f.save()
  assert.equal(f.history.watchProgress, 11 * 3600)
})

for (const reason of ['teardown', 'background', 'never presented', 'not ready']) {
  test(`does not save a pending seek during ${reason}`, async () => {
    const f = await fixture()
    f.element.currentTime = 4 * 3600
    if (reason === 'teardown') f.view.playerTeardownInProgress = true
    if (reason === 'background') f.view.isCurrentlyPresented = () => false
    if (reason === 'never presented') f.view.hasBeenPresented = false
    if (reason === 'not ready') f.view.canSaveWatchProgress = false
    f.save()
    assert.equal(f.history.watchProgress, 11 * 3600)
  })
}
test('saves progress while a hidden Watch page plays in the mini player', async () => {
  const f = await fixture()
  f.element.currentTime = 4 * 3600
  f.element.dispatchEvent(new Event('seeking'))
  f.view.isCurrentlyPresented = () => false
  f.player.presentedOutsideTab = true
  f.save()
  assert.equal(f.history.watchProgress, 4 * 3600)
})

test('a seek before the first load creates a complete new history entry', async () => {
  const f = await fixture(false)
  f.element.currentTime = 14400
  f.element.dispatchEvent(new Event('seeking'))
  f.save()
  assert.equal(f.history.watchProgress, 14400)
  assert.equal(f.history.title, 'Long video')
  assert.equal(f.history.lengthSeconds, 52991)
  assert.equal(f.history.authorId, 'channel')
  assert.ok(f.history.timeWatched > 0)
})

test('a save before the first history write lands keeps a watched mark that is still saving', async () => {
  const f = await fixture(false)
  f.view.watchedMarkPendingVideoIds.add(f.view.videoId)
  f.element.currentTime = 50000
  f.element.dispatchEvent(new Event('seeking'))
  f.save()
  assert.equal(f.history.watchProgress, 50000)
  assert.equal(f.history.isWatched, true)
})

test('late /next metadata replaces the /player metadata once the pending history write lands', async () => {
  const history = new Map()
  let finishFirstWrite
  const view = {
    refreshHistoryMetadata,
    addToHistory,
    writeHistory,
    $store: { state: { history: { historyDeferred: false } } },
    isCurrentVideoLoad: () => true,
    get historyEntry() { return history.get(this.videoId) },
    get historyEntryExists() { return history.has(this.videoId) },
    updateHistory: async record => { history.set(record.videoId, record) },
    videoId: 'aaaaaaaaaaa',
    videoTitle: '/next title',
    videoLengthSeconds: 60,
    watchedMarkPendingVideoIds: new Set(),
    channelId: 'channel',
    // A history or progress write still in flight, which stores progress 42 when it lands
    latestHistoryWrite: new Promise(resolve => { finishFirstWrite = resolve }),
  }

  const refresh = view.refreshHistoryMetadata(1, view.videoId)
  history.set(view.videoId, { videoId: view.videoId, title: '/player title', watchProgress: 42 })
  // A pause saves progress while the refresh waits
  let finishProgressWrite
  view.latestHistoryWrite = new Promise(resolve => { finishProgressWrite = resolve })
  finishFirstWrite()
  await new Promise(resolve => setTimeout(resolve))
  assert.equal(history.get(view.videoId).title, '/player title')
  history.get(view.videoId).watchProgress = 50
  finishProgressWrite()
  await refresh
  assert.equal(history.get(view.videoId).title, '/next title')
  assert.equal(history.get(view.videoId).watchProgress, 50)
})

test('a flush also waits for the writes of an earlier flush, which quitting the app would cut off', async () => {
  let now = Date.now()
  let finishWrite
  const tracker = createWatchTimeTracker(() => true, () => new Promise(resolve => { finishWrite = resolve }), { now: () => now })
  tracker.track()
  now += 1000
  tracker.track()
  tracker.flush()
  let flushed = false
  const exitFlush = tracker.flush().then(() => { flushed = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(flushed, false)
  finishWrite()
  await exitFlush
  assert.equal(flushed, true)
})

test('quitting waits for every running history write, also of a page that closed, earlier than the latest, or started meanwhile', async () => {
  const pending = () => {
    let finish
    trackAppExitWrite(new Promise(resolve => { finish = resolve }))
    return finish
  }
  const finishClosedPageWrite = pending()
  let finishWatchedMark
  let finishLatestSave
  const task = () => {
    finishWatchedMark = pending()
    finishLatestSave = pending()
  }
  addAppExitTask(task)
  let quit = false
  const quitting = runAppExitTasks().then(() => { quit = true })
  await new Promise(resolve => setImmediate(resolve))
  // Playback goes on while quitting waits, and can save again.
  const finishPlaybackSave = pending()
  for (const finish of [() => finishLatestSave(), () => finishWatchedMark(), finishClosedPageWrite]) {
    finish()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(quit, false)
  }
  finishPlaybackSave()
  await quitting
  assert.equal(quit, true)
  removeAppExitTask(task)
})

test('a save while the startup history read failed keeps the stored record once it can be read', async () => {
  const stored = { videoId: 'aaaaaaaaaaa', isWatched: true, watchProgress: 30, lastViewedPlaylistId: 'playlist' }
  const history = new Map()
  const writes = []
  let readFails = true
  const view = {
    addToHistory,
    writeHistory,
    $store: {
      state: { history: { historyDeferred: true } },
      dispatch: async (type, [videoId]) => {
        assert.equal(type, 'ensureHistoryEntries')
        if (readFails) throw new Error('read failed')
        history.set(videoId, { ...stored })
      },
    },
    get historyEntry() { return history.get(this.videoId) },
    updateHistory: async record => { writes.push(record) },
    videoId: 'aaaaaaaaaaa',
    watchedMarkPendingVideoIds: new Set(),
    rememberHistory: true,
    savesHistory: true,
    videoTitle: 'Title',
    videoLengthSeconds: 60,
    channelId: 'channel',
  }
  const originalError = console.error
  console.error = () => {}
  try {
    // A record built without the stored one would reset its watched mark and playlist
    assert.equal(await view.addToHistory(40), false)
  } finally {
    console.error = originalError
  }
  assert.deepEqual(writes, [])

  readFails = false
  await view.addToHistory(45)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].isWatched, true)
  assert.equal(writes[0].lastViewedPlaylistId, 'playlist')
  assert.equal(writes[0].watchProgress, 45)
})

/** A Watch view that plays the video from a playlist and saves both in the history. */
function playlistHistoryView(view) {
  const defaults = {
    startPlaybackHistory,
    addToHistory,
    writeHistory,
    saveLastViewedPlaylist: methods.saveLastViewedPlaylist,
    lastViewedPlaylistUpdate,
    saveVideoHistoryWithLastViewedPlaylist: true,
    playlistId: 'playlist',
    playlistType: 'user',
    playlistItemId: 'item',
    historyEngaged: true,
    videoPlayerLoaded: true,
    rememberHistory: true,
    savesHistory: true,
    watchedPercentageThreshold: 90,
    watchedProgressSavingEnabled: true,
    watchedMarkPendingVideoIds: new Set(),
    historyChosenSeconds: 12,
    timestamp: null,
    videoId: 'aaaaaaaaaaa',
    videoTitle: 'Title',
    videoLengthSeconds: 60,
    handlePlaylistPersisting() {},
    updateLocalPlaylistLastPlayedAtSometimes() {},
  }
  // Keeps the getters in `view`
  return Object.defineProperties(defaults, Object.getOwnPropertyDescriptors(view))
}

test('joining the history with progress saving off keeps the stored progress the startup read missed, and saves the playlist after it', async () => {
  const stored = { videoId: 'aaaaaaaaaaa', watchProgress: 30, isWatched: false }
  const history = new Map()
  const writes = []
  const view = playlistHistoryView({
    $store: {
      state: { history: { historyDeferred: true } },
      // The startup read missed the record, which this read finds
      dispatch: async (_type, [videoId]) => { history.set(videoId, { ...stored }) },
    },
    get historyEntry() { return history.get(this.videoId) },
    updateHistory: async record => { writes.push(record) },
    // A playlist saved before the new entry would be replaced by it
    updateLastViewedPlaylist: playlist => { writes.push(playlist) },
    watchedProgressSavingEnabled: false,
  })
  view.startPlaybackHistory()
  await view.latestHistoryWrite
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(writes.length, 2)
  assert.equal(writes[0].watchProgress, 30)
  assert.deepEqual({ ...writes[1] }, { videoId: 'aaaaaaaaaaa', lastViewedPlaylistId: 'playlist', lastViewedPlaylistType: 'user', lastViewedPlaylistItemId: 'item' })
})

test('while history is deferred, the playlist is saved after the next record write that succeeds, also for a cached entry', async () => {
  const writes = []
  let failWrite = true
  const view = playlistHistoryView({
    $store: { state: { history: { historyDeferred: true } } },
    // Read by the targeted startup read, with another playlist than this playback's
    historyEntry: { videoId: 'aaaaaaaaaaa', watchProgress: 30, isWatched: false, lastViewedPlaylistId: 'other' },
    updateHistory: async record => {
      if (failWrite) return false
      writes.push(record)
      return true
    },
    updateLastViewedPlaylist: playlist => { writes.push(playlist) },
    pendingLastViewedPlaylist: null,
    handlePlaylistPersisting() { throw new Error('the playlist must wait for the record write') },
  })
  view.startPlaybackHistory()
  await view.latestHistoryWrite
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(writes, [], 'a failed record write keeps the playlist for the next one')

  failWrite = false
  await view.addToHistory(20)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(writes.length, 2)
  assert.equal(writes[0].watchProgress, 20)
  assert.deepEqual({ ...writes[1] }, { videoId: 'aaaaaaaaaaa', lastViewedPlaylistId: 'playlist', lastViewedPlaylistType: 'user', lastViewedPlaylistItemId: 'item' })

  // Another video starting while a write is in flight doesn't take its playlist
  writes.length = 0
  let finishWrite
  view.updateHistory = record => new Promise(resolve => {
    finishWrite = () => {
      writes.push(record)
      resolve(true)
    }
  })
  view.pendingLastViewedPlaylist = lastViewedPlaylistUpdate.call(view)
  const inFlight = view.addToHistory(25)
  view.pendingLastViewedPlaylist = null
  finishWrite()
  await inFlight
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(writes.length, 2)
  assert.equal(writes[1].lastViewedPlaylistId, 'playlist')
})

test('playing a video on its own keeps its saved playlist, and a link to a playlist without the video clears it', () => {
  const update = view => lastViewedPlaylistUpdate.call(playlistHistoryView({ playlistItemId: null, ...view }))
  assert.equal(update({ playlistId: undefined, playlistType: '', tabRoute: { query: {} } }), null)
  assert.equal(update({ playlistId: '', playlistType: '', tabRoute: { query: { playlistId: 'playlist' } } }).lastViewedPlaylistId, '')
  // Played from the queue, it was last played from the playlist it was queued from
  const queuedFromPlaylist = { playlistId: 'queued', playlistType: 'user', playlistItemId: 'item' }
  assert.deepEqual(update({ playlistId: undefined, playlistType: '', tabRoute: { query: {} }, queuedFromPlaylist }), {
    videoId: 'aaaaaaaaaaa', lastViewedPlaylistId: 'queued', lastViewedPlaylistType: 'user', lastViewedPlaylistItemId: 'item',
  })
  assert.equal(update({ tabRoute: { query: { playlistId: 'playlist' } }, queuedFromPlaylist }).lastViewedPlaylistId, 'playlist')
  // Removing it from the playlist while it was queued already cleared the playlist
  removedItemId = 'item'
  assert.equal(update({ playlistId: undefined, playlistType: '', tabRoute: { query: {} }, queuedFromPlaylist }), null)
  removedItemId = null
})

test('a replay from the queue saves its playlist after the one the first play is still saving', async () => {
  const saved = []
  let finishRead
  const view = playlistHistoryView({
    $store: {
      state: { history: { historyDeferred: true } },
      dispatch: () => new Promise(resolve => { finishRead = resolve }),
    },
    updateHistory: async () => true,
    updateLastViewedPlaylist: async playlist => { saved.push(playlist.lastViewedPlaylistId) },
    handleQueuedReplay: methods.handleQueuedReplay,
    persistReplayedPlaylist: methods.persistReplayedPlaylist,
    tabRoute: { query: {} },
    playlistId: '',
    queuedFromPlaylist: { playlistId: 'first', playlistType: 'user', playlistItemId: 'item' },
  })
  view.startPlaybackHistory()
  view.handleQueuedReplay({ fromPlaylist: { playlistId: 'second', playlistType: 'user', playlistItemId: 'item' } })
  finishRead()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(saved.at(-1), 'second')
})

test('a record saved while the playlist of a replay is still saving keeps that playlist', async () => {
  let stored = { videoId: 'aaaaaaaaaaa', watchProgress: 30, isWatched: false, lastViewedPlaylistId: 'first' }
  let queue = Promise.resolve()
  // The datastore applies writes in order, and the cache follows once each completes
  const write = change => (queue = queue.then(() => new Promise(resolve => setImmediate(() => {
    stored = change(stored)
    resolve(true)
  }))))
  const sent = []
  // Reactive like the component, whose state reads back as proxies
  const view = reactive(playlistHistoryView({
    $store: { state: { history: { historyDeferred: false } } },
    get historyEntry() { return stored },
    pendingLastViewedPlaylist: null,
    latestHistoryWrite: null,
    playbackHistoryStarted: true,
    updateHistory: record => write(() => ({ ...record })),
    updateLastViewedPlaylist: playlist => {
      sent.push(playlist.lastViewedPlaylistId)
      return write(record => ({ ...record, ...playlist }))
    },
    persistReplayedPlaylist: methods.persistReplayedPlaylist,
    tabRoute: { query: {} },
    playlistId: '',
    queuedFromPlaylist: null,
  }))
  methods.handleQueuedReplay.call(view, { fromPlaylist: { playlistId: 'second', playlistType: 'user', playlistItemId: 'item' } })
  await Promise.resolve()
  assert.deepEqual(sent, ['second'])
  await view.addToHistory(40)
  await view.latestHistoryWrite
  await queue
  assert.equal(stored.watchProgress, 40)
  assert.equal(stored.lastViewedPlaylistId, 'second')
})

test('refreshing the metadata of a video that just joined the history keeps the playlist still being saved', async () => {
  let stored
  let queue = Promise.resolve()
  // The datastore applies writes in order, and the cache follows once each completes
  const write = change => (queue = queue.then(() => new Promise(resolve => setImmediate(() => {
    stored = change(stored)
    resolve(true)
  }))))
  const view = playlistHistoryView({
    $store: { state: { history: { historyDeferred: false } } },
    get historyEntry() { return stored },
    get historyEntryExists() { return stored !== undefined },
    latestHistoryWrite: null,
    isCurrentVideoLoad: () => true,
    refreshHistoryMetadata,
    handlePlaylistPersisting: methods.handlePlaylistPersisting,
    updateHistory: record => write(() => ({ ...record })),
    updateLastViewedPlaylist: playlist => write(record => ({ ...record, ...playlist })),
  })
  view.startPlaybackHistory()
  await view.refreshHistoryMetadata(1, view.videoId)
  await view.latestHistoryWrite
  await queue
  assert.equal(stored.lastViewedPlaylistId, 'playlist')
})

test('unmarking the playing video as watched stays until it plays again', async () => {
  const history = new Map()
  let paused = false
  const view = {
    ...Object.fromEntries(Object.entries(methods).filter(([name]) => [
      'addToHistory', 'writeHistory', 'markAsWatchedIfFinished', 'hasWatchedEnough', 'saveWatchedMark', 'isWatchedMarkApplied', 'handlePlayerEnded',
    ].includes(name))),
    $store: { state: { history: { historyDeferred: false } } },
    savesHistory: true,
    playbackHistoryStarted: true,
    watchedProgressSavingEnabled: true,
    watchedPercentageThreshold: 90,
    watchedMarkPendingVideoIds: new Set(),
    watchedMarkScopes: new Set(),
    watchedElsewherePlaylists: new Set(),
    videoId: 'aaaaaaaaaaa',
    videoLengthSeconds: 100,
    isPlaybackPaused: () => paused,
    isPlaybackPresented: () => true,
    get historyEntry() { return history.get(this.videoId) },
    updateHistory: async record => { history.set(record.videoId, record) },
    removeFromPlaylistIfWatched() {},
    markWatchTimeCompleted() {},
    engageHistory() {},
    handleVideoEnded() {},
  }
  const isWatched = () => history.get(view.videoId)?.isWatched === true
  const unmark = () => history.set(view.videoId, { ...history.get(view.videoId), isWatched: false })
  const playTo = async seconds => {
    view.markAsWatchedIfFinished(seconds)
    await new Promise(setImmediate)
  }

  // A video watched earlier, unmarked before this playback reaches the threshold
  history.set(view.videoId, { videoId: view.videoId, isWatched: true })
  await playTo(10)
  unmark()
  await playTo(89)
  assert.equal(isWatched(), false)
  await playTo(91)
  assert.equal(isWatched(), true, 'Watching it to the threshold still marks it')

  unmark()
  await playTo(92)
  assert.equal(isWatched(), false, 'The next time update keeps it unmarked')
  view.handlePlayerEnded()
  paused = true
  await playTo(100)
  assert.equal(isWatched(), false, 'So does its end')

  paused = false
  await playTo(1)
  assert.equal(isWatched(), false)
  await playTo(91)
  assert.equal(isWatched(), true, 'Playing it again marks it')
})
