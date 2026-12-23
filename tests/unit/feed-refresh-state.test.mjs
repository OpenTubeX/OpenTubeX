import assert from 'node:assert/strict'
import test from 'node:test'

// Each import stands for a window, which share the locks and the channel
globalThis.window = { addEventListener() {} }
const NativeBroadcastChannel = globalThis.BroadcastChannel
/** The channel of each window, by its name */
const channels = new Map()
let openingWindow = null
globalThis.BroadcastChannel = class extends NativeBroadcastChannel {
  /** The deliveries of the messages held back, see `holdMessages` */
  held = null

  constructor(name) {
    super(name)
    // Lets the test process exit
    this.unref()
    if (openingWindow) channels.set(openingWindow, this)
  }

  addEventListener(type, listener, options) {
    super.addEventListener(type, (event) => {
      if (this.held) this.held.push({ data: event.data, deliver: () => listener(event) })
      else listener(event)
    }, options)
  }
}

/** @param {string} window */
async function openWindow(window) {
  const { createCrossWindowRefresh } = await import(`../../src/renderer/helpers/feedRefreshState.js?window=${window}`)
  openingWindow = window
  try {
    return createCrossWindowRefresh('test-feed')
  } finally {
    openingWindow = null
  }
}

/**
 * Holds back the messages that reach a window, as their delivery isn't
 * ordered with the locks
 * @param {string} window
 */
function holdMessages(window) {
  const channel = channels.get(window)
  channel.held = []
  return {
    /** @param {(data: any) => boolean} matches */
    received: matches => until(() => channel.held.some(({ data }) => matches(data))),
    deliver() {
      const held = channel.held
      channel.held = null
      held.forEach(({ deliver }) => deliver())
    }
  }
}

/** @param {(data: any) => boolean} matches */
function nextMessage(matches) {
  const observer = new BroadcastChannel('opentubex-test-feed-refresh')
  return new Promise((resolve) => {
    observer.addEventListener('message', ({ data }) => {
      if (!matches(data)) return
      observer.close()
      // Once the windows received it as well
      setImmediate(resolve)
    })
  })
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
  // What the checks would load counts as loading until they ran
  const pendingChecks = () => windows.map(window => window.checkPending.value)
  const pendingWhileRefreshing = pendingChecks()
  refresh.end()
  await until(() => started.length > 0)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(started.length, 1)
  const pendingWhileStarted = pendingChecks()

  needed = false
  started[0].refresh.end()
  await Promise.all(checks)
  assert.equal(started.length, 1)
  assert.deepEqual(pendingWhileRefreshing, [true, true])
  assert.deepEqual(pendingWhileStarted, windows.map((_, index) => index !== started[0].index))
  assert.deepEqual(pendingChecks(), [false, false])
})

test('a call that arrives once the check ran checks again', async () => {
  const window = await openWindow('checking-again')
  let needed = ['followed first']
  const loaded = []
  let later
  await window.checkWhenIdle(() => {
    const refresh = window.start()
    loaded.push(...needed)
    // Followed right after the refresh took its channels
    needed = ['followed later']
    later = window.checkWhenIdle(() => { loaded.push(...needed) })
    refresh.end(true)
  })
  await later
  assert.deepEqual(loaded, ['followed first', 'followed later'])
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
    announced.then(() => setImmediate(() => next.end(true)))
  }))
  refresh.end(true)
  await Promise.all(checks)
  await until(() => windows.every(window => !window.refreshing.value))
  assert.equal(attempts.length, 1)
  observer.close()
})

test('what a refresh attempted counts for the waiting windows once it settled, not when its window closed before', async () => {
  const waiting = await openWindow('closing-waiting')
  const refreshing = await openWindow('closing-refreshing')
  /** @param {(refresh: ReturnType<typeof refreshing.start>) => void} settle */
  async function attemptedOnceIdle(settle) {
    const refresh = refreshing.start()
    const announced = nextMessage(data => data.type === 'attempted')
    refresh.attempt(['attempted'])
    await announced
    let attempted
    const check = waiting.checkWhenIdle((value) => { attempted = value.has('attempted') })
    await settle(refresh)
    await check
    return attempted
  }

  // Ended without a result, like a window that closes
  assert.equal(await attemptedOnceIdle(refresh => refresh.end()), false)
  assert.equal(await attemptedOnceIdle(refresh => refresh.end(true)), true)
  assert.equal(await attemptedOnceIdle(async (refresh) => {
    waiting.cancel()
    await until(() => refresh.signal.aborted)
    refresh.end()
  }), true)
  // Also when its window closes before it hears of the cancel
  assert.equal(await attemptedOnceIdle((refresh) => {
    const { deliver } = holdMessages('closing-refreshing')
    waiting.cancel()
    refresh.end()
    deliver()
  }), true)
  // Or when another window canceled it
  const canceling = await openWindow('closing-canceling')
  assert.equal(await attemptedOnceIdle(async (refresh) => {
    await until(() => canceling.refreshing.value)
    const { deliver } = holdMessages('closing-refreshing')
    const canceled = nextMessage(data => data.type === 'cancel')
    canceling.cancel()
    await canceled
    refresh.end()
    deliver()
  }), true)
  // Only what it named last counts, not the channels that a sync unfollowed before it loaded them
  assert.equal(await attemptedOnceIdle(async (refresh) => {
    const announced = nextMessage(data => data.type === 'attempted' && data.keys.includes('other'))
    refresh.attempt(['other'])
    await announced
    refresh.end(true)
  }), false)
})

test('a window counts the attempt of a refresh it knows settled, also before it heard of the attempt or found its mark', async () => {
  const waiting = await openWindow('settled-waiting')
  const refreshing = await openWindow('settled-refreshing')

  // Canceled before the window heard what it attempted, and ended before it heard of the cancel
  const canceled = refreshing.start()
  await until(() => waiting.refreshing.value)
  const toWaiting = holdMessages('settled-waiting')
  canceled.attempt(['attempted'])
  await toWaiting.received(data => data.type === 'attempted')
  let attempted
  const check = waiting.checkWhenIdle((value) => { attempted = value.has('attempted') })
  const toRefreshing = holdMessages('settled-refreshing')
  waiting.cancel()
  toWaiting.deliver()
  canceled.end()
  await check
  toRefreshing.deliver()
  assert.equal(attempted, true)

  // Finished, though the window marked a later refresh before the waiting one looked for the mark
  const toWaitingLater = holdMessages('settled-waiting')
  const finished = refreshing.start()
  const { lockName } = await new Promise(resolve => toWaitingLater.received(data => data.type === 'started').then(() => {
    resolve(channels.get('settled-waiting').held.find(({ data }) => data.type === 'started').data)
  }))
  // Holds the refresh's lock, so the waiting window only gets it after that
  let releaseHold
  const released = new Promise((resolve) => { releaseHold = resolve })
  const held = new Promise(resolve => navigator.locks.request(lockName, () => {
    resolve()
    return released
  }))
  finished.attempt(['attempted'])
  attempted = undefined
  const laterCheck = waiting.checkWhenIdle((value) => { attempted = value.has('attempted') })
  finished.end(true)
  await held
  const later = refreshing.start()
  later.attempt(['other'])
  later.end(true)
  await toWaitingLater.received(data => data.type === 'finished')
  toWaitingLater.deliver()
  releaseHold()
  await laterCheck
  assert.equal(attempted, true)
})

test('a refresh that left something to load checks once, in one window, what the others didn\'t load', async () => {
  const windows = [await openWindow('left-a'), await openWindow('left-b')]
  // Both left the same channel to load, and their own attempts don't count
  const refreshes = windows.map(window => window.start())
  refreshes.forEach(refresh => refresh.attempt(['left']))
  refreshes.forEach(refresh => refresh.end())
  const announced = nextMessage(data => data.type === 'attempted' && data.keys.includes('left'))
  const started = []
  await Promise.all(windows.map((window, index) => refreshes[index].checkWhenIdle((attempted) => {
    if (attempted.has('left')) return
    const next = window.start()
    started.push(next)
    next.attempt(['left'])
    // Fails to load it once the windows were told that it tried
    announced.then(() => next.end(true))
  })))
  assert.equal(started.length, 1)
  await until(() => windows.every(window => !window.refreshing.value))
})

test('a cancel that reaches a window after the canceled refresh ended stops what its refresh left', async () => {
  const waiting = await openWindow('late-cancel-waiting')
  const refreshing = await openWindow('late-cancel-refreshing')
  const refresh = refreshing.start()
  await until(() => waiting.refreshing.value)
  const ended = waiting.start()
  ended.end()

  const { deliver } = holdMessages('late-cancel-waiting')
  let checked = false
  const check = ended.checkWhenIdle(() => { checked = true })
  refreshing.cancel()
  assert.equal(refresh.signal.aborted, true)
  refresh.end()
  // The lock tells the waiting window that the refresh ended before the message tells why
  await until(() => !waiting.refreshing.value)
  await check
  assert.equal(checked, false)
  deliver()
})

test('a cancel stops what refreshes that started before it left, also those the canceling window didn\'t know', async () => {
  const refreshing = await openWindow('unknown-refreshing')
  const waiting = await openWindow('unknown-waiting')
  const canceling = await openWindow('unknown-canceling')
  const { deliver } = holdMessages('unknown-canceling')
  const other = refreshing.start()
  await until(() => waiting.refreshing.value)
  const ended = waiting.start()

  const canceled = nextMessage(data => data.type === 'cancel')
  canceling.cancel()
  await canceled
  assert.equal(ended.signal.aborted, false)
  assert.equal(other.signal.aborted, false)
  ended.end()
  let checked = false
  const check = ended.checkWhenIdle(() => { checked = true })
  other.end()
  await check
  assert.equal(checked, false)

  // Unlike a refresh that started after it
  const later = waiting.start()
  later.end()
  let laterChecked = false
  await later.checkWhenIdle(() => { laterChecked = true })
  assert.equal(laterChecked, true)
  deliver()
})

test('a cancel stops what a refresh it targeted left, also when that refresh ended before it heard of the cancel', async () => {
  const refreshing = await openWindow('ended-refreshing')
  const canceling = await openWindow('ended-canceling')
  const refresh = refreshing.start()
  await until(() => canceling.refreshing.value)

  const { deliver } = holdMessages('ended-refreshing')
  canceling.cancel()
  assert.equal(refresh.signal.aborted, false)
  refresh.end()
  let checked = false
  await refresh.checkWhenIdle(() => { checked = true })
  assert.equal(checked, false)
  deliver()
})

test('what refreshes that ran with a refresh attempted doesn\'t count for what it left, also when the windows hear of it later', async () => {
  const names = ['late-attempt-a', 'late-attempt-b']
  const windows = [await openWindow(names[0]), await openWindow(names[1])]
  const blocking = (await openWindow('late-attempt-blocking')).start()
  await until(() => windows.every(window => window.refreshing.value))
  const held = names.map(holdMessages)
  // Both loaded an earlier follow of the channel
  const refreshes = windows.map(window => window.start())
  refreshes.forEach(refresh => refresh.attempt(['left']))
  refreshes.forEach(refresh => refresh.end())
  const started = []
  const checks = windows.map((window, index) => refreshes[index].checkWhenIdle((attempted) => {
    if (attempted.has('left')) return
    const announced = nextMessage(data => data.type === 'attempted' && data.keys.includes('left'))
    const next = window.start()
    started.push(next)
    next.attempt(['left'])
    // Fails to load it once the windows were told that it tried
    announced.then(() => next.end(true))
  }))
  // The windows hear of the other's attempt only while their checks wait
  await Promise.all(held.map(({ received }) => received(data => data.type === 'attempted')))
  held.forEach(({ deliver }) => deliver())
  blocking.end()
  await Promise.all(checks)
  assert.equal(started.length, 1)
  await until(() => windows.every(window => !window.refreshing.value))
})

test('a cancel delivered late doesn\'t replace the mark of a newer one', async () => {
  const waiting = await openWindow('newest-mark-waiting')
  const refreshing = await openWindow('newest-mark-refreshing')
  const canceling = await openWindow('newest-mark-canceling')
  const refresh = refreshing.start()
  await until(() => waiting.refreshing.value && canceling.refreshing.value)

  const toRefreshing = holdMessages('newest-mark-refreshing')
  // Reaches the refreshing window only after its own cancel
  canceling.cancel()
  await toRefreshing.received(data => data.type === 'cancel')
  const ended = waiting.start()
  ended.end()
  const toWaiting = holdMessages('newest-mark-waiting')
  let checked = false
  const check = ended.checkWhenIdle(() => { checked = true })
  refreshing.cancel()
  toRefreshing.deliver()
  refresh.end()
  await check
  assert.equal(checked, false)
  toWaiting.deliver()
})
