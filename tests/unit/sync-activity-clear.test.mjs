import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

async function fixture({ fail = false, locked = true } = {}) {
  let saved = { alice: '0003', bob: '0007' }
  let pending = Promise.resolve()
  const writes = []
  const commits = []
  const { default: { actions } } = await loadModule('src/renderer/store/modules/settings.js', {
    navigator: locked
      ? {
          locks: {
            request(_name, operation) {
              pending = pending.catch(() => {}).then(operation)
              return pending
            }
          }
        }
      : {},
    DBSettingHandlers: {
      async findValue(_id) {
        assert.equal(_id, 'syncServerActivityClearedThrough')
        return { ...saved }
      },
      async upsert(_id, value) {
        if (fail) throw new Error('Disk full')
        await new Promise(resolve => setImmediate(resolve))
        saved = { ...value }
        writes.push(saved)
      },
    },
  })
  return {
    update: value => actions.updateSyncServerActivityClearedThrough({ commit: (_id, value) => commits.push(value) }, value),
    saved: () => saved,
    writes,
    commits,
  }
}

for (const locked of [true, false]) {
  test(`an older window cannot lower a saved activity cutoff (${locked ? 'locked' : 'single context'})`, async () => {
    const f = await fixture({ locked })
    await f.update({ alice: '0002' })
    assert.deepEqual(f.saved(), { alice: '0003', bob: '0007' })
  })
}

test('concurrent clears preserve the newest cutoff and other accounts', async () => {
  const f = await fixture()
  await Promise.all([
    f.update({ alice: '0009' }),
    f.update({ alice: '0005', carol: '0004' }),
  ])
  assert.deepEqual(f.saved(), { alice: '0009', bob: '0007', carol: '0004' })
  assert.equal(f.writes.length, 2)
  assert.deepEqual(f.commits.at(-1), f.saved())
})

test('failed cutoff persistence rejects without committing a dismissal', async () => {
  const f = await fixture({ fail: true })
  await assert.rejects(f.update({ alice: '0009' }), /Disk full/)
  assert.equal(f.commits.length, 0)
  assert.deepEqual(f.saved(), { alice: '0003', bob: '0007' })
})
