import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ClosedWindowHistory } from '../../src/main/tabs/ClosedWindowHistory.js'

test('closed windows restore once each, newest first, with independent snapshots', async () => {
  const history = new ClosedWindowHistory()
  const session = { tabs: [{ id: 'first', previewFileName: 'deleted.webp' }], activeTabId: 'first' }
  history.remember(session)
  session.tabs[0].id = 'second'
  history.remember(session)
  const restored = []
  const create = async data => restored.push(data)
  await history.restore(create)
  await history.restore(create)
  await history.restore(create)
  assert.deepEqual(restored.map(data => data.tabs[0].id), ['second', 'first'])
  assert.equal(restored[1].activeTabId, 'first')
  assert.equal(restored[1].tabs[0].previewFileName, undefined)
})

test('serializes overlapping restores and preserves newest-first order after failure', async () => {
  const history = new ClosedWindowHistory()
  history.remember({ tabs: [{ id: 'older' }] })
  history.remember({ tabs: [{ id: 'newer' }] })
  let rejectFirst
  const started = []
  const first = history.restore(async session => {
    started.push(session.tabs[0].id)
    await new Promise((resolve, reject) => { rejectFirst = reject })
  })
  const failed = assert.rejects(first, /failed/)
  const second = history.restore(async session => { started.push(session.tabs[0].id) })
  await new Promise(setImmediate)
  assert.deepEqual(started, ['newer'])
  history.remember({ tabs: [{ id: 'newest' }] })
  rejectFirst(new Error('failed'))
  await failed
  await second
  await history.restore(async session => { started.push(session.tabs[0].id) })
  await history.restore(async session => { started.push(session.tabs[0].id) })
  assert.deepEqual(started, ['newer', 'newest', 'newer', 'older'])
})

test('windows closed before a restart can still be reopened after it, once each', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'closed-window-history-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'closed-windows.json')
  const window = id => ({ sessionId: id, tabs: [{ id, url: `app://bundle/index.html#/watch/${id}` }] })
  const reopen = async history => {
    let reopened = null
    await history.restore(async session => { reopened = session.sessionId })
    return reopened
  }

  const beforeRestart = new ClosedWindowHistory(file)
  beforeRestart.remember(window('older'))
  beforeRestart.remember(window('newer'))
  await beforeRestart.settled()

  const afterRestart = new ClosedWindowHistory(file)
  // A window closed while the saved ones load is newer than all of them
  afterRestart.remember(window('newest'))
  assert.equal(await reopen(afterRestart), 'newest')
  assert.equal(await reopen(afterRestart), 'newer')
  await afterRestart.settled()

  const afterSecondRestart = new ClosedWindowHistory(file)
  assert.equal(await reopen(afterSecondRestart), 'older')
  assert.equal(await reopen(afterSecondRestart), null)
  await afterSecondRestart.settled()
})

test('quitting while a window reopens waits until it leaves the saved history', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'closed-window-history-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'closed-windows.json')
  const history = new ClosedWindowHistory(file)
  history.remember({ tabs: [{ id: 'tab', url: 'app://bundle/index.html#/history' }] })
  let finishCreating
  let creating
  const created = new Promise(resolve => { creating = resolve })
  const restored = history.restore(() => new Promise(resolve => {
    finishCreating = resolve
    creating()
  }))
  await created
  let settled = false
  const quit = history.settled().then(() => { settled = true })
  await new Promise(setImmediate)
  assert.equal(settled, false)
  finishCreating()
  await Promise.all([restored, quit])

  let reopened = false
  await new ClosedWindowHistory(file).restore(async () => { reopened = true })
  assert.equal(reopened, false)
})
