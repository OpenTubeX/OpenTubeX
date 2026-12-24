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

test('reports the latest device when it changes during a query, and subscribes again after the audio server exits', async () => {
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
  ;(await nextQuery()).resolve('Speakers')
  subscriptions[0].onExit()
  const afterExit = watcher.getDevice()
  ;(await nextQuery()).reject(new Error('Connection refused'))
  assert.equal(await afterExit, 'Speakers')
  assert.equal(subscriptions.length, 2)
  assert.deepEqual(changes, ['Speakers', 'Headphones', 'Speakers'])
})
