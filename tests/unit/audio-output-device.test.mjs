import assert from 'node:assert/strict'
import test from 'node:test'

import { createAudioOutputDeviceWatcher, parseAudioOutputDevice } from '../../src/main/audioOutputDevice.js'

const SINKS = `Sink #59
\tState: SUSPENDED
\tName: alsa_output.pci-0000_04_00.6.analog-stereo
\tDescription: Built-in Audio Analog Stereo
\tPorts:
\t\tanalog-output-speaker: Speakers (type: Speaker, priority: 10000, availability unknown)
\t\tanalog-output-headphones: Headphones (type: Headphones, priority: 9900, not available)
\tActive Port: analog-output-speaker
\tFormats:
\t\tpcm

Sink #60
\tState: RUNNING
\tName: tunnel
\tDescription: Living room
\tFormats:
\t\tpcm
`

test('names the default output device and its port from pactl output', () => {
  const parse = name => parseAudioOutputDevice(`Server Name: PulseAudio\nDefault Sink: ${name}\nDefault Source: mic\n`, SINKS)
  assert.equal(parse('alsa_output.pci-0000_04_00.6.analog-stereo'), 'Built-in Audio Analog Stereo | analog-output-speaker')
  assert.equal(parse('tunnel'), 'Living room')
  assert.equal(parse('disconnected'), null)
  assert.equal(parseAudioOutputDevice('Server Name: PulseAudio\n', SINKS), null)
})

test('reports the latest device when it changes during a query, and follows the audio server again after it restarts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const changes = []
  const queries = []
  const subscriptions = []
  const watcher = createAudioOutputDeviceWatcher({
    onChange: device => changes.push(device),
    query: () => new Promise((resolve, reject) => queries.push({ resolve, reject })),
    subscribe: (onEvent, onExit) => {
      subscriptions.push({ onEvent, onExit })
      return () => {}
    }
  })
  const nextQuery = async () => {
    while (queries.length === 0) await new Promise(resolve => setImmediate(resolve))
    return queries.shift()
  }

  const first = watcher.getDevice()
  const outdated = await nextQuery()
  const second = watcher.getDevice()
  outdated.resolve('Speakers')
  ;(await nextQuery()).resolve('Headphones')
  assert.deepEqual(await Promise.all([first, second]), ['Headphones', 'Headphones'])
  assert.equal(subscriptions.length, 1)

  subscriptions[0].onEvent()
  t.mock.timers.tick(50)
  ;(await nextQuery()).resolve('Speakers')
  subscriptions[0].onExit()
  t.mock.timers.tick(1000)
  assert.equal(subscriptions.length, 2)
  subscriptions[1].onExit()
  ;(await nextQuery()).reject(new Error('Connection refused'))
  t.mock.timers.tick(2000)
  assert.equal(subscriptions.length, 3)
  ;(await nextQuery()).resolve('Headphones')
  // Opening another player asks nothing while the subscription runs.
  assert.equal(await watcher.getDevice(), 'Headphones')
  assert.equal(queries.length, 0)
  assert.equal(subscriptions.length, 3)
  // It asks again after a change that is not read yet, or could not be read.
  subscriptions[2].onEvent()
  const afterEvent = watcher.getDevice()
  ;(await nextQuery()).reject(new Error('Timeout'))
  assert.equal(await afterEvent, 'Headphones')
  const afterFailure = watcher.getDevice()
  ;(await nextQuery()).resolve('Speakers')
  assert.equal(await afterFailure, 'Speakers')
  assert.deepEqual(changes, ['Speakers', 'Headphones', 'Speakers', 'Headphones', 'Speakers'])

  watcher.stop()
  subscriptions[2].onExit()
  t.mock.timers.tick(60_000)
  assert.equal(subscriptions.length, 3)
})

test('finds a device after the audio server starts late, but stops looking without one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const startsAfter of [3, Infinity]) {
    const changes = []
    let subscriptions = 0
    let exit
    const watcher = createAudioOutputDeviceWatcher({
      onChange: device => changes.push(device),
      query: async () => subscriptions > startsAfter ? 'Speakers' : null,
      subscribe: (onEvent, onExit) => {
        subscriptions++
        exit = onExit
        return () => {}
      }
    })
    assert.equal(await watcher.getDevice(), null)
    for (let i = 0; i < 20 && changes.length === 0; i++) {
      exit()
      t.mock.timers.tick(60_000)
      await new Promise(resolve => setImmediate(resolve))
    }
    assert.deepEqual(changes, startsAfter === 3 ? ['Speakers'] : [])
    assert.equal(subscriptions, startsAfter === 3 ? 4 : 6)
  }
})
