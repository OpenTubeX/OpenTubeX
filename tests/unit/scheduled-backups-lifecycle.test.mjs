import assert from 'node:assert/strict'
import test from 'node:test'

import { resolving, runMainApp } from '../helpers/main-app.mjs'

async function lifecycle(platform) {
  const calls = []
  const app = await runMainApp({
    backgroundSubscriptions: { setBackground: async () => calls.push('background') },
    clearInterval: () => calls.push('clear timer'),
    scheduledBackups: { stop: async () => calls.push('stop backups') },
    tray: { __proto__: resolving, ensure: () => calls.push('tray') },
  }, { app: { quit: () => calls.push('quit') }, platform })
  app.mainWindow = {}
  return { app, calls }
}

test('macOS keeps scheduled backups running after the last window closes and stops them on application quit', async () => {
  const { app, calls } = await lifecycle('darwin')
  app.appEvents.emit('window-all-closed')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [])
  assert.equal(app.mainWindow, null)

  app.isQuitting = true
  app.appEvents.emit('will-quit', { preventDefault: () => calls.push('wait for cleanup') })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['wait for cleanup', 'clear timer', 'stop backups', 'quit'])
})

test('Linux stops scheduled backups and exits after the last window closes', async () => {
  const { app, calls } = await lifecycle('linux')
  app.appEvents.emit('window-all-closed')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['clear timer', 'stop backups', 'quit'])
})

for (const platform of ['linux', 'win32']) {
  test(`${platform} Quit from windowless background mode waits for the active backup`, async () => {
    const { app, calls } = await lifecycle(platform)
    const finished = Promise.withResolvers()
    app.scheduledBackups.stop = async () => { calls.push('stop backups'); await finished.promise }
    app.keepRefreshingInBackground = true
    app.appEvents.emit('window-all-closed')
    assert.deepEqual(calls, ['tray', 'background'])
    assert.equal(app.mainWindow, null)
    app.isQuitting = true
    app.appEvents.emit('will-quit', { preventDefault: () => calls.push('wait for cleanup') })
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, ['tray', 'background', 'wait for cleanup', 'clear timer', 'stop backups'])
    finished.resolve()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, ['tray', 'background', 'wait for cleanup', 'clear timer', 'stop backups', 'quit'])
    app.appEvents.emit('will-quit', { preventDefault: () => assert.fail('completed cleanup must allow Quit') })
  })
}

for (const platform of ['linux', 'win32', 'darwin']) {
  test(`${platform} overlapping window closure and Quit share backup cleanup`, async () => {
    const { app, calls } = await lifecycle(platform)
    const finished = Promise.withResolvers()
    app.isQuitting = true
    app.scheduledBackups.stop = async () => { calls.push('stop backups'); await finished.promise }
    app.appEvents.emit('window-all-closed')
    app.appEvents.emit('will-quit', { preventDefault() {} })
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, ['clear timer', 'stop backups'])
    finished.resolve()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, ['clear timer', 'stop backups', 'quit'])
  })
}
