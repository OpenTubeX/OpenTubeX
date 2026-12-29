import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { IpcChannels } from '../../src/constants.js'
import { loadCastIpc } from '../helpers/cast-ipc.mjs'

async function fixture(stand = {}) {
  const attempts = []
  let focused = true
  let finishValidation
  const event = {
    sender: { id: 1, isFocused: () => focused, isDestroyed: () => false, once() {} },
    senderFrame: { url: 'app://bundle/index.html' }
  }
  const defaultSession = {
    resolveHost: async () => ({ endpoints: [{ address: '93.184.215.14', family: 'ipv4' }] }),
    resolveProxy: async () => 'DIRECT',
  }
  const { api, handlers, userActivation } = await loadCastIpc(event, { settings: {} }, {
    getDlnaFfmpegExecutable: () => new Promise((_resolve, reject) => { finishValidation = () => reject(new Error('FFmpeg unavailable')) }),
    session: { defaultSession },
    startDlnaCast: async (_owner, payload, _headers, _mux, _addresses, resolveProxy) => {
      attempts.push({ ...payload, resolveProxy })
      return { castId: 'cast-1' }
    },
    stopDlnaCast: async () => {},
    isActiveDlnaCast: () => true,
    powerSaveBlocker: { start: () => 1, stop() {} },
    ...stand,
  })
  const start = mock.fn(handlers.get(IpcChannels.DLNA_START))
  handlers.set(IpcChannels.DLNA_START, start)
  return {
    dlna: api.dlna,
    attempts,
    invocations: () => start.mock.callCount(),
    defaultSession,
    userActivation,
    finish() { finishValidation() },
    blur() { focused = false }
  }
}

const payload = {
  deviceId: 'tv',
  mediaUrl: 'https://media.example/video.mp4',
  audioUrl: 'https://media.example/audio.m4a',
  fallbackMediaUrl: 'https://media.example/complete.mp4',
  title: 'Video',
  startSeconds: 12
}
const { audioUrl: _audioUrl, fallbackMediaUrl: _fallbackMediaUrl, ...videoOnly } = payload

test('slow mux validation falls back within the original authorized start after focus and activation expire', async () => {
  const f = await fixture()
  const pending = f.dlna.start(payload)
  f.blur()
  f.userActivation.isActive = false
  f.finish()
  const result = await pending
  assert.equal(result.castId, 'cast-1')
  assert.equal(result.usedFallback, true)
  assert.equal(f.invocations(), 1, 'fallback must stay inside the original main-process operation')
  assert.equal(f.attempts[0].mediaUrl, payload.fallbackMediaUrl)
  assert.equal(f.attempts[0].audioUrl, undefined)
  assert.equal(f.attempts[0].startSeconds, 12)
})

test('a fresh cast still requires both a user gesture and initial window focus', async () => {
  const f = await fixture()
  f.userActivation.isActive = false
  assert.match((await f.dlna.start(payload)).error, /user action/)
  assert.equal(f.invocations(), 0)
  f.userActivation.isActive = true
  f.blur()
  assert.match((await f.dlna.start(payload)).error, /active OpenTubeX window/)
  assert.equal(f.attempts.length, 0)
})

test('a source the relay would refuse does not start a cast', async () => {
  const f = await fixture()
  f.defaultSession.resolveHost = async () => ({ endpoints: [{ address: '192.168.1.10', family: 'ipv4' }] })
  assert.match((await f.dlna.start(videoOnly)).error, /not allowed/)
  assert.equal(f.attempts.length, 0)
})

test('a proxied source does not start a cast, and the relay resolves the proxy for every hop', async () => {
  const f = await fixture()
  f.defaultSession.resolveProxy = async url => url === videoOnly.mediaUrl ? 'PROXY 127.0.0.1:8080' : 'DIRECT'
  assert.match((await f.dlna.start(videoOnly)).error, /direct route/)
  assert.equal(f.attempts.length, 0)

  f.defaultSession.resolveProxy = async () => 'DIRECT'
  assert.equal((await f.dlna.start(videoOnly)).castId, 'cast-1')
  f.defaultSession.resolveProxy = async url => `PROXY ${new URL(url).hostname}:1080`
  assert.equal(await f.attempts[0].resolveProxy('https://redirect.example/video'), 'PROXY redirect.example:1080')
})

test('a stop that finishes after the next cast started keeps that cast awake', async () => {
  const active = new Set()
  let nextId = 1
  let finishStop
  const f = await fixture({
    powerSaveBlocker: { start: () => { active.add(nextId); return nextId++ }, stop: id => active.delete(id) },
    stopDlnaCast: () => new Promise(resolve => { finishStop = () => resolve(true) }),
  })
  assert.equal((await f.dlna.start(videoOnly)).castId, 'cast-1')
  const stopping = f.dlna.stop('cast-1')
  assert.equal((await f.dlna.start(videoOnly)).castId, 'cast-1')
  finishStop()
  assert.equal(await stopping, true)
  assert.equal(active.size, 1)
})

test('a cast stopped while it was starting does not keep the machine awake', async () => {
  let started = 0
  const f = await fixture({
    powerSaveBlocker: { start: () => ++started, stop() {} },
    // e.g. the window closed during the initial seek and its listener stopped the cast
    isActiveDlnaCast: () => false,
  })
  assert.equal((await f.dlna.start(videoOnly)).castId, 'cast-1')
  assert.equal(started, 0)
})
