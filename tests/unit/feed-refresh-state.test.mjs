import assert from 'node:assert/strict'
import test from 'node:test'

// Each import stands for a window, which share the locks and the channel
globalThis.window = { addEventListener() {} }
const NativeBroadcastChannel = globalThis.BroadcastChannel
globalThis.BroadcastChannel = class extends NativeBroadcastChannel {
  constructor(name) {
    super(name)
    // Lets the test process exit
    this.unref()
  }
}

/** @param {string} window */
async function openWindow(window) {
  const { createCrossWindowRefresh } = await import(`../../src/renderer/helpers/feedRefreshState.js?window=${window}`)
  return createCrossWindowRefresh('test-feed')
}

/** @param {() => boolean} condition */
async function until(condition) {
  for (let attempt = 0; !condition(); attempt++) {
    assert.ok(attempt < 1000, 'timed out')
    await new Promise(resolve => setTimeout(resolve, 1))
  }
}

test('every window shows and can cancel the refresh of another', async () => {
  const first = await openWindow('first')
  const second = await openWindow('second')
  const refresh = first.start()
  assert.equal(first.refreshing.value, true)
  await until(() => second.refreshing.value)

  second.cancel()
  await until(() => refresh.signal.aborted)
  // Work that waits for the refreshes learns about the cancel in every window
  assert.equal(second.cancels.value, 1)
  await until(() => first.cancels.value === 1)
  assert.equal(first.refreshing.value, true)
  refresh.end()
  assert.equal(first.refreshing.value, false)
  await until(() => !second.refreshing.value)

  // A window that opens during a refresh finds it through its lock
  const next = second.start()
  const third = await openWindow('third')
  await until(() => third.refreshing.value && first.refreshing.value)
  // A cancel only stops the refreshes that the canceling window knew about
  const later = first.start()
  third.cancel()
  await until(() => next.signal.aborted)
  assert.equal(later.signal.aborted, false)
  next.end()
  later.end()
  await until(() => !first.refreshing.value && !second.refreshing.value && !third.refreshing.value)
})

test('a refresh that replaces the running one of its window keeps it refreshing', async () => {
  const window = await openWindow('replacing')
  const replaced = window.start()
  const refresh = window.start()
  assert.equal(replaced.signal.aborted, true)
  replaced.end()
  assert.equal(window.refreshing.value, true)
  refresh.end()
  assert.equal(window.refreshing.value, false)
})

test('of the windows that wait for a refresh, one starts the next and the others wait for that', async () => {
  const windows = [await openWindow('waiting-a'), await openWindow('waiting-b')]
  const refreshing = await openWindow('waiting-refreshing')
  const refresh = refreshing.start()
  await until(() => windows.every(window => window.refreshing.value))

  // The running refresh lacks what changed since it started, until a later one loads it
  let needed = true
  const started = []
  const checks = windows.map((window, index) => {
    const check = () => {
      if (needed) started.push({ index, refresh: window.start() })
    }
    const pending = window.checkWhenIdle(check)
    // Calls made meanwhile share the check
    assert.equal(window.checkWhenIdle(check), pending)
    return pending
  })
  refresh.end()
  await until(() => started.length > 0)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(started.length, 1)

  needed = false
  started[0].refresh.end()
  await Promise.all(checks)
  assert.equal(started.length, 1)
})

test('a channel that failed in the refresh the windows waited for doesn\'t refresh them again', async () => {
  const refreshing = await openWindow('failing-refreshing')
  const refresh = refreshing.start()
  refresh.attempt(['followed', 'failing'])
  const windows = [await openWindow('failing-a'), await openWindow('failing-b')]
  await until(() => windows.every(window => window.refreshing.value))

  const observer = new BroadcastChannel('opentubex-test-feed-refresh')
  const announced = new Promise((resolve) => {
    observer.addEventListener('message', ({ data }) => {
      if (data.type === 'attempted' && data.keys.includes('added')) resolve()
    })
  })
  // Followed after the refresh started, and fails to load as well
  const followed = ['followed', 'failing', 'added']
  const loaded = new Set(['followed'])
  const attempts = []
  const checks = windows.map(window => window.checkWhenIdle((attempted) => {
    if (!followed.some(key => !loaded.has(key) && !attempted.has(key))) return
    attempts.push(followed)
    const next = window.start()
    next.attempt(followed)
    // Fails once the windows were told what it tried
    announced.then(() => setImmediate(next.end))
  }))
  refresh.end()
  await Promise.all(checks)
  await until(() => windows.every(window => !window.refreshing.value))
  assert.equal(attempts.length, 1)
  observer.close()
})
