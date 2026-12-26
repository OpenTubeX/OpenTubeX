import assert from 'node:assert/strict'
import test from 'node:test'

import { tabMediaCoordinator } from '../../src/renderer/tabs/TabMediaCoordinator.js'
import { stubGlobals } from '../helpers/globals.mjs'

/** Unregisters the tabs after the test. */
function releaseTabs(t, ...tabIds) {
  t.after(() => {
    for (const tabId of tabIds) {
      tabMediaCoordinator.setMiniPlayer(tabId, false)
      tabMediaCoordinator.unregister(tabId)
    }
    tabMediaCoordinator.setPresented(null)
  })
}

test('video clock updates do not republish unchanged media controls', t => {
  const calls = { handlers: 0, metadata: 0, playback: 0, ipc: 0, positions: [] }
  releaseTabs(t, 'performance-player')
  stubGlobals(t, {
    navigator: {
      mediaSession: {
        set metadata(value) { calls.metadata++ },
        set playbackState(value) { calls.playback++ },
        setActionHandler() { calls.handlers++ },
        setPositionState(state) { calls.positions.push(state) },
      }
    },
    window: { ftElectron: { tabs: { setMediaSessionState() { calls.ipc++ } } } },
  })
  tabMediaCoordinator.setPresented('performance-player')
  tabMediaCoordinator.setActionHandlers('performance-player', 'player', { pause() {} })
  tabMediaCoordinator.setMetadata('performance-player', { title: 'Video' })
  tabMediaCoordinator.setPlaybackState('performance-player', 'playing')
  calls.handlers = calls.metadata = calls.playback = calls.ipc = 0
  calls.positions.length = 0
  for (let position = 1; position <= 60; position++) {
    tabMediaCoordinator.setPositionState('performance-player', { duration: 120, position, playbackRate: 1 }, 'playing')
  }
  assert.equal(calls.positions.length, 60, 'position must keep updating')
  assert.equal(calls.positions.at(-1).position, 60)
  assert.equal(calls.handlers, 0)
  assert.equal(calls.metadata, 0)
  assert.equal(calls.playback, 0)
  assert.equal(calls.ipc, 0)
})

function enableCapacitorMode(t) {
  const previous = process.env.IS_CAPACITOR
  process.env.IS_CAPACITOR = 'true'
  t.after(() => {
    if (previous === undefined) {
      delete process.env.IS_CAPACITOR
    } else {
      process.env.IS_CAPACITOR = previous
    }
  })
}

test('explicit tab actions restart the presented player without controlling a playing background tab', t => {
  const actions = []
  releaseTabs(t, 'current-video', 'background-video')
  tabMediaCoordinator.setPresented('current-video')
  tabMediaCoordinator.setActionHandlers('current-video', 'player', {
    seekto: details => actions.push(['current', details.seekTime]),
    play: () => actions.push(['current', 'play']),
  })
  tabMediaCoordinator.setActionHandlers('background-video', 'player', {
    seekto: details => actions.push(['background', details.seekTime]),
    play: () => actions.push(['background', 'play']),
  })
  tabMediaCoordinator.setPlaybackState('background-video', 'playing')
  tabMediaCoordinator.dispatchAction('seekto', { seekTime: 0 }, 'current-video')
  tabMediaCoordinator.dispatchAction('play', {}, 'current-video')
  assert.deepEqual(actions, [['current', 0], ['current', 'play']])
  tabMediaCoordinator.dispatchAction('play')
  assert.deepEqual(actions.at(-1), ['background', 'play'])
})

test('Android keeps the playing WebView tab as media owner while browsing another tab', t => {
  enableCapacitorMode(t)
  const actions = []
  releaseTabs(t, 'playing-video', 'history-tab')
  tabMediaCoordinator.setPresented('playing-video')
  tabMediaCoordinator.setActionHandlers('playing-video', 'player', { pause: () => actions.push('pause') })
  tabMediaCoordinator.setPlaybackState('playing-video', 'playing')
  tabMediaCoordinator.setPresented('history-tab')
  tabMediaCoordinator.dispatchAction('pause')
  assert.deepEqual(actions, ['pause'])
})

test('starting another Android video pauses the previous player', t => {
  enableCapacitorMode(t)
  const pauses = []
  releaseTabs(t, 'first-video', 'second-video')
  tabMediaCoordinator.setPresented('first-video')
  tabMediaCoordinator.setActionHandlers('first-video', 'player', { pause: () => pauses.push('first') })
  tabMediaCoordinator.setPlaybackState('first-video', 'playing')
  tabMediaCoordinator.setPresented('second-video')
  tabMediaCoordinator.setPlaybackState('second-video', 'playing')
  assert.deepEqual(pauses, ['first'])
})

test('new Android playback takes media controls from an older mini player', t => {
  enableCapacitorMode(t)
  const actions = []
  releaseTabs(t, 'old-mini', 'new-video')

  tabMediaCoordinator.setPresented('old-mini')
  tabMediaCoordinator.setActionHandlers('old-mini', 'player', {
    pause: () => actions.push('old')
  })
  tabMediaCoordinator.setPlaybackState('old-mini', 'playing')
  tabMediaCoordinator.setMiniPlayer('old-mini', true)
  tabMediaCoordinator.setPresented('new-video')
  tabMediaCoordinator.setActionHandlers('new-video', 'player', {
    pause: () => actions.push('new')
  })
  tabMediaCoordinator.setPlaybackState('new-video', 'playing')

  tabMediaCoordinator.dispatchAction('pause')
  assert.deepEqual(actions, ['old', 'new'])
})

test('keeps Android media controls on a detached cross-tab mini player', async (t) => {
  enableCapacitorMode(t)
  const actions = []
  releaseTabs(t, 'video-tab', 'other-tab')
  stubGlobals(t, { navigator: { mediaSession: { setActionHandler() {} } } })

  tabMediaCoordinator.setPresented('video-tab')
  tabMediaCoordinator.setActionHandlers('video-tab', 'player', {
    pause: () => actions.push('pause')
  })
  tabMediaCoordinator.setPlaybackState('video-tab', 'playing')
  tabMediaCoordinator.setMiniPlayer('video-tab', true)
  tabMediaCoordinator.setPresented('other-tab')
  await Promise.resolve()

  assert.deepEqual(actions, [])
  tabMediaCoordinator.dispatchAction('pause')
  assert.deepEqual(actions, ['pause'])
})

test('releases Android media ownership when a mini player is torn down', async (t) => {
  enableCapacitorMode(t)
  const actions = []
  releaseTabs(t, 'removed-mini-player', 'replacement-tab')

  tabMediaCoordinator.setPresented('removed-mini-player')
  tabMediaCoordinator.setActionHandlers('removed-mini-player', 'player', {
    pause: () => actions.push('pause')
  })
  tabMediaCoordinator.setPlaybackState('removed-mini-player', 'playing')
  tabMediaCoordinator.setMiniPlayer('removed-mini-player', true)

  // Mirrors the player component's teardown before its handlers are removed.
  tabMediaCoordinator.setMiniPlayer('removed-mini-player', false)
  tabMediaCoordinator.setActionHandlers('removed-mini-player', 'player', {})
  tabMediaCoordinator.setPlaybackState('removed-mini-player', 'none')
  tabMediaCoordinator.setPresented('replacement-tab')
  await Promise.resolve()

  tabMediaCoordinator.dispatchAction('pause')
  assert.deepEqual(actions, [])
})

test('keeps media controls associated with a paused PiP video', (t) => {
  const handlers = new Map()
  const played = []
  releaseTabs(t, 'pip-tab', 'active-tab')
  stubGlobals(t, { navigator: { mediaSession: { setActionHandler: (action, handler) => handlers.set(action, handler) } } })

  tabMediaCoordinator.setActionHandlers('pip-tab', 'player', {
    play: () => played.push('pip-tab')
  })
  tabMediaCoordinator.setMetadata('pip-tab', { title: 'PiP video' })
  tabMediaCoordinator.setPlaybackState('pip-tab', 'playing')

  tabMediaCoordinator.setActionHandlers('active-tab', 'player', {
    play: () => played.push('active-tab')
  })
  tabMediaCoordinator.setMetadata('active-tab', { title: 'Active video' })
  tabMediaCoordinator.setPresented('active-tab')

  tabMediaCoordinator.setPictureInPicture('pip-tab', true)
  tabMediaCoordinator.setPlaybackState('pip-tab', 'paused')
  handlers.get('play')()

  assert.deepEqual(played, ['pip-tab'])

  tabMediaCoordinator.setPictureInPicture('pip-tab', false)
  handlers.get('play')()

  assert.deepEqual(played, ['pip-tab', 'active-tab'])

  tabMediaCoordinator.unregister('pip-tab')
  tabMediaCoordinator.setPictureInPicture('pip-tab', true)
  handlers.get('play')()

  assert.deepEqual(played, ['pip-tab', 'active-tab', 'active-tab'])
})

test('dispatches native menu actions to the media session owner', (t) => {
  const dispatched = []
  releaseTabs(t, 'dock-tab')
  stubGlobals(t, { navigator: { mediaSession: { setActionHandler() {} } } })

  tabMediaCoordinator.setPresented('dock-tab')
  tabMediaCoordinator.setActionHandlers('dock-tab', 'player', {
    play: () => dispatched.push('play'),
    pause: () => dispatched.push('pause')
  })
  tabMediaCoordinator.setActionHandlers('dock-tab', 'playlist', {
    previoustrack: () => dispatched.push('previous'),
    nexttrack: () => dispatched.push('next')
  })
  tabMediaCoordinator.setPlaybackState('dock-tab', 'playing')

  tabMediaCoordinator.dispatchAction('play')
  tabMediaCoordinator.dispatchAction('pause')
  tabMediaCoordinator.dispatchAction('previoustrack')
  tabMediaCoordinator.dispatchAction('nexttrack')
  tabMediaCoordinator.dispatchAction('unsupported')

  assert.deepEqual(dispatched, ['play', 'pause', 'previous', 'next'])
})

test('pauses every playing tab and asks paused tabs that may resume on their own', (t) => {
  const paused = []
  const tabs = { 'first-android-tab': 'playing', 'second-android-tab': 'playing', 'switching-android-tab': 'paused' }
  releaseTabs(t, ...Object.keys(tabs))

  for (const [tabId, playbackState] of Object.entries(tabs)) {
    tabMediaCoordinator.setActionHandlers(tabId, 'player', {
      pause: (details) => paused.push([tabId, details.pending === true])
    })
    tabMediaCoordinator.setPlaybackState(tabId, playbackState)
  }
  tabMediaCoordinator.pauseAll()

  // A format switch reports paused but resumes when it finishes, so the player decides.
  assert.deepEqual(paused, [['first-android-tab', false], ['second-android-tab', false], ['switching-android-tab', true]])
})

test('reconciles playing state from the presented video clock', (t) => {
  releaseTabs(t, 'clock-tab')
  const mediaSession = {
    playbackState: 'none',
    setActionHandler () {},
    setPositionState () {}
  }
  stubGlobals(t, { navigator: { mediaSession } })

  tabMediaCoordinator.setPresented('clock-tab')
  tabMediaCoordinator.setMetadata('clock-tab', { title: 'Clock video' })
  tabMediaCoordinator.setPlaybackState('clock-tab', 'none')
  tabMediaCoordinator.setPositionState(
    'clock-tab',
    { duration: 120, position: 30, playbackRate: 1 },
    'playing'
  )

  assert.equal(mediaSession.playbackState, 'playing')
})

test('clearing calls from unmounting children do not re-register a closed tab', t => {
  releaseTabs(t, 'closed-tab', 'other-tab')
  stubGlobals(t, { navigator: {}, window: {} })

  tabMediaCoordinator.setPresented('closed-tab')
  tabMediaCoordinator.setActionHandlers('closed-tab', 'player', { pause() {} })
  tabMediaCoordinator.setMetadata('closed-tab', { title: 'Video' })
  tabMediaCoordinator.setPlaybackState('closed-tab', 'playing')
  assert.equal(tabMediaCoordinator.isRegistered('closed-tab'), true)

  // The tab shell unregisters in beforeUnmount, then the Watch children clear
  // their own state during their teardown.
  tabMediaCoordinator.unregister('closed-tab')
  tabMediaCoordinator.setMetadata('closed-tab', null)
  tabMediaCoordinator.setActionHandlers('closed-tab', 'player', {})
  tabMediaCoordinator.setActionHandlers('closed-tab', 'playlist', {})
  tabMediaCoordinator.setPlaybackState('closed-tab', 'none')
  tabMediaCoordinator.setPositionState('closed-tab', null)
  tabMediaCoordinator.setMiniPlayer('closed-tab', false)
  assert.equal(tabMediaCoordinator.isRegistered('closed-tab'), false)

  // A dead tab must not become the presented one either: metadata from a live
  // tab takes over as before.
  tabMediaCoordinator.setMetadata('other-tab', { title: 'Other' })
  assert.equal(tabMediaCoordinator.isRegistered('other-tab'), true)
  tabMediaCoordinator.setPlaybackState('other-tab', 'playing')
  assert.equal(tabMediaCoordinator.isRegistered('closed-tab'), false)
})

test('a player keeps its media actions when another player in the same tab reconfigures or closes', t => {
  releaseTabs(t, 'two-player-tab')
  stubGlobals(t, { navigator: {}, window: {} })

  const pauses = []
  tabMediaCoordinator.setPresented('two-player-tab')
  tabMediaCoordinator.setActionHandlers('two-player-tab', 'player-mini', { pause: () => pauses.push('mini') })
  tabMediaCoordinator.setActionHandlers('two-player-tab', 'player-external', { pause: () => pauses.push('external') })
  tabMediaCoordinator.dispatchAction('pause', {}, 'two-player-tab')

  // Shaka reconfiguring the mini player registers its handlers again.
  tabMediaCoordinator.setActionHandlers('two-player-tab', 'player-mini', { pause: () => pauses.push('mini') })
  tabMediaCoordinator.dispatchAction('pause', {}, 'two-player-tab')

  tabMediaCoordinator.setActionHandlers('two-player-tab', 'player-mini', {})
  tabMediaCoordinator.dispatchAction('pause', {}, 'two-player-tab')
  assert.deepEqual(pauses, ['external', 'external', 'external'])
})
