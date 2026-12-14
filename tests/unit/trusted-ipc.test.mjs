import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { APP_URL, importWithElectron, ipcEvent } from '../helpers/main-process.mjs'

/** A stand-in for `ipcMain` or `webContents.ipc` */
function createIpc() {
  const ipc = new EventEmitter()
  const handlers = new Map()
  ipc.handle = (channel, handler) => handlers.set(channel, handler)
  ipc.invoke = (channel, event, ...args) => handlers.get(channel)(event, ...args)
  return ipc
}

const ipcMain = createIpc()
const [{ handleTrusted, onTrusted }] = await importWithElectron([
  new URL('../../src/main/ipc.js', import.meta.url).href,
], { ipcMain, BrowserWindow: { getAllWindows: () => [] } })

/** @param {string} [url] @param {boolean} [focused] */
const eventFrom = (url = APP_URL, focused = true) => ipcEvent(url, { isFocused: () => focused })
const untrustedEvents = [eventFrom('https://example.com/'), { senderFrame: null, sender: { isFocused: () => true } }]

test('trusted handlers answer only OpenTubeX pages, and focused ones only focused windows', async () => {
  const calls = []
  handleTrusted('any', (_event, value) => { calls.push(value); return 'result' }, null)
  handleTrusted('focused', () => 'result', false, { requireFocus: true })
  handleTrusted('throwing', () => 'result', new Error('Invalid request'))

  for (const event of untrustedEvents) {
    assert.equal(ipcMain.invoke('any', event, 1), null)
    assert.equal(ipcMain.invoke('focused', event), false)
    assert.throws(() => ipcMain.invoke('throwing', event), /Invalid request/)
  }
  assert.equal(ipcMain.invoke('focused', eventFrom(APP_URL, false)), false)
  assert.deepEqual(calls, [])

  assert.equal(ipcMain.invoke('any', eventFrom(APP_URL, false), 2), 'result')
  assert.equal(ipcMain.invoke('focused', eventFrom()), 'result')
  assert.equal(ipcMain.invoke('throwing', eventFrom()), 'result')
  assert.deepEqual(calls, [2])
})

test('trusted listeners ignore other senders and stop once removed', () => {
  const windowIpc = createIpc()
  const calls = []
  const remove = onTrusted('message', (_event, value) => calls.push(value), { requireFocus: true, ipc: windowIpc })

  for (const event of untrustedEvents) windowIpc.emit('message', event, 'untrusted')
  windowIpc.emit('message', eventFrom(APP_URL, false), 'unfocused')
  // Registered on the window's IPC only
  ipcMain.emit('message', eventFrom(), 'other target')
  windowIpc.emit('message', eventFrom(), 'trusted')
  remove()
  windowIpc.emit('message', eventFrom(), 'removed')

  assert.deepEqual(calls, ['trusted'])
  assert.equal(windowIpc.listenerCount('message'), 0)
})
