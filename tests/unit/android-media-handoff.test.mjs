import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import '@capacitor/core'

// The Android plugin is registered when the helper is first imported, so this
// file sets up Capacitor before loading the coordinator.
const calls = []
let refusesService = false
globalThis.Capacitor.PluginHeaders = [{
  name: 'AndroidMediaSession',
  methods: [{ name: 'update', rtype: 'promise' }, { name: 'clear', rtype: 'promise' }]
}]
globalThis.Capacitor.nativePromise = (plugin, method, options) => {
  if (plugin === 'AndroidMediaSession') calls.push(method === 'clear' ? 'clear' : `${options.state.playbackState} ${options.state.title}`)
  return refusesService ? Promise.reject(new Error('Refused')) : Promise.resolve()
}
process.env.IS_CAPACITOR = '1'
process.env.IS_ANDROID = '1'
const { tabMediaCoordinator } = await import('../../src/renderer/tabs/TabMediaCoordinator.js')

test('Android keeps the playback service from a video end until the next video plays', async t => {
  t.after(() => tabMediaCoordinator.unregister('handoff-tab'))
  const playVideo = title => {
    tabMediaCoordinator.setMetadata('handoff-tab', { title })
    tabMediaCoordinator.setActionHandlers('handoff-tab', 'player', { pause() {} })
    tabMediaCoordinator.setPlaybackState('handoff-tab', 'playing')
  }
  const replacePlayer = () => {
    tabMediaCoordinator.setActionHandlers('handoff-tab', 'player', {})
    tabMediaCoordinator.setPlaybackState('handoff-tab', 'none')
    tabMediaCoordinator.setMetadata('handoff-tab', null)
  }
  tabMediaCoordinator.setPresented('handoff-tab')
  playVideo('First')
  await setImmediate()

  // A background app cannot start the service again for the queued video.
  calls.length = 0
  tabMediaCoordinator.endPlayback('handoff-tab')
  replacePlayer()
  assert.equal(tabMediaCoordinator.holdsPlaybackService('handoff-tab'), true, 'a hidden next player can start')
  playVideo('Second')
  await setImmediate()
  assert.deepEqual(calls, ['paused First', 'playing Second'])

  // Without a next video, the ended video's notification goes away.
  tabMediaCoordinator.endPlayback('handoff-tab')
  tabMediaCoordinator.releaseEndedPlayback('handoff-tab')
  await setImmediate()
  assert.equal(calls.at(-1), 'clear')
})

test('Android keeps the playback service while a video loads, until it plays or fails', async t => {
  t.after(() => tabMediaCoordinator.unregister('start-tab'))
  tabMediaCoordinator.setPresented('start-tab')

  // Play in Background starts the service before the video has a player.
  calls.length = 0
  tabMediaCoordinator.holdPlaybackStart('start-tab', { title: 'First' })
  assert.equal(tabMediaCoordinator.holdsPlaybackService('start-tab'), true)
  tabMediaCoordinator.setMetadata('start-tab', { title: 'First' })
  tabMediaCoordinator.setPlaybackState('start-tab', 'playing')
  assert.equal(tabMediaCoordinator.holdsPlaybackService('start-tab'), false)
  await setImmediate()
  assert.deepEqual(new Set(calls), new Set(['playing First']))

  // The replaced player still reports its position before it goes away.
  calls.length = 0
  tabMediaCoordinator.holdPlaybackStart('start-tab')
  tabMediaCoordinator.setPositionState('start-tab', { duration: 10, position: 5, playbackRate: 1 }, 'playing')
  tabMediaCoordinator.setPlaybackState('start-tab', 'none')
  await setImmediate()
  assert.equal(tabMediaCoordinator.holdsPlaybackService('start-tab'), true)
  assert.equal(calls.includes('clear'), false, 'a hidden app could not start the service again')

  tabMediaCoordinator.releasePlaybackStart('start-tab')
  await setImmediate()
  assert.equal(calls.at(-1), 'clear')

  // The controls show it instead of a mini player that is paused in another tab.
  t.after(() => tabMediaCoordinator.unregister('mini-tab'))
  tabMediaCoordinator.setMetadata('mini-tab', { title: 'Mini' })
  tabMediaCoordinator.setPlaybackState('mini-tab', 'playing')
  tabMediaCoordinator.setMiniPlayer('mini-tab', true)
  tabMediaCoordinator.setPlaybackState('mini-tab', 'paused')
  tabMediaCoordinator.holdPlaybackStart('start-tab', { title: 'Next' })
  await setImmediate()
  assert.equal(calls.at(-1), 'playing Next')
  // They also act on that video.
  const paused = []
  tabMediaCoordinator.setActionHandlers('mini-tab', 'player', { pause: () => paused.push('mini') })
  tabMediaCoordinator.setActionHandlers('start-tab', 'player', { pause: () => paused.push('next') })
  tabMediaCoordinator.dispatchAction('pause')
  assert.deepEqual(paused, ['next'])
  tabMediaCoordinator.setMiniPlayer('mini-tab', false)

  // A hidden player waits for the app if Android refused the service.
  t.mock.method(console, 'error', () => {})
  refusesService = true
  tabMediaCoordinator.holdPlaybackStart('start-tab', { title: 'Refused' })
  // Loading its media asks again before Android answered.
  tabMediaCoordinator.holdPlaybackStart('start-tab')
  await setImmediate()
  refusesService = false
  assert.equal(tabMediaCoordinator.holdsPlaybackService('start-tab'), false)

  // Closing the page of an ended video leaves the service to the next page's media.
  tabMediaCoordinator.setPlaybackState('start-tab', 'playing')
  tabMediaCoordinator.endPlayback('start-tab')
  tabMediaCoordinator.releasePlaybackStart('start-tab')
  assert.equal(tabMediaCoordinator.holdsPlaybackService('start-tab'), true)
  tabMediaCoordinator.releaseEndedPlayback('start-tab')
})

test('repeated reports of the same end keep the handoff deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => tabMediaCoordinator.unregister('deadline-tab'))
  tabMediaCoordinator.setPresented('deadline-tab')
  tabMediaCoordinator.setMetadata('deadline-tab', { title: 'Ended' })
  tabMediaCoordinator.setPlaybackState('deadline-tab', 'playing')
  tabMediaCoordinator.endPlayback('deadline-tab')
  t.mock.timers.tick(60_000)
  tabMediaCoordinator.endPlayback('deadline-tab')
  t.mock.timers.tick(60_000)
  assert.equal(tabMediaCoordinator.holdsPlaybackService('deadline-tab'), false)
  await setImmediate()
  assert.equal(calls.at(-1), 'clear')
})
