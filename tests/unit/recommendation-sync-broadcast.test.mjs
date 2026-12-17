import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { DBActions, IpcChannels } from '../../src/constants.js'

const source = await readFile(new URL('../../src/main/datastoreIpc.js', import.meta.url), 'utf8')
const start = source.indexOf('  // Recommendation learning')
const handlerSource = source.slice(start, source.indexOf('  // Watch Stats', start))

/**
 * The main process's recommendation request handler, with a store whose
 * reads the test controls: each read removes expired records or not, and
 * then returns its snapshot or fails.
 */
function setup() {
  const sent = []
  const reads = []
  const recommendations = {
    find({ onExpired }) {
      const read = Promise.withResolvers()
      reads.push({
        expire: () => onExpired(),
        succeed: () => read.resolve({ records: [], revision: 1 }),
        fail: () => read.reject(new Error('Snapshot failed')),
      })
      return read.promise
    },
    record: async () => ({ revision: 2, record: { _id: 'video' } }),
    remove: async () => ({ records: [], revision: 3 }),
    reset: async () => ({ records: [], revision: 4 }),
  }
  let handler
  vm.runInNewContext(`${handlerSource}`, {
    DBActions,
    IpcChannels,
    handleDatastoreRequests: (channel, callback) => { handler = callback },
    resolveScope: async () => ({ scope: null, handlers: { recommendations } }),
    sendToOtherAppWindows: (_sender, channel, payload) => sent.push(payload),
  })
  const request = (action, data) => handler({ sender: {} }, { action, data })
  return { sent, reads, request }
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('reads send their snapshot only when they or a failed read removed expired records', async () => {
  const { sent, reads, request } = setup()
  const unchanged = request(DBActions.GENERAL.FIND)
  await settle()
  reads[0].succeed()
  await unchanged
  assert.equal(sent.length, 0, 'a read that removed nothing is not sent')

  const failed = request(DBActions.GENERAL.FIND)
  await settle()
  reads[1].expire()
  reads[1].fail()
  await assert.rejects(failed)
  assert.equal(sent.length, 0)

  const retry = request(DBActions.GENERAL.FIND)
  await settle()
  reads[2].succeed()
  await retry
  assert.equal(sent.length, 1, 'the next read sends the removal the failed one could not')

  const after = request(DBActions.GENERAL.FIND)
  await settle()
  reads[3].succeed()
  await after
  assert.equal(sent.length, 1)
})

test('a read that started before a failed read removed records still sends them', async () => {
  const { sent, reads, request } = setup()
  const first = request(DBActions.GENERAL.FIND)
  const second = request(DBActions.GENERAL.FIND)
  await settle()
  reads[0].expire()
  reads[0].fail()
  await assert.rejects(first)
  reads[1].succeed()
  await second
  assert.equal(sent.length, 1)
})

test('recorded events, which hold only their record, leave a pending removal to the next read', async () => {
  const { sent, reads, request } = setup()
  const failed = request(DBActions.GENERAL.FIND)
  await settle()
  reads[0].expire()
  reads[0].fail()
  await assert.rejects(failed)

  await request(DBActions.GENERAL.UPSERT, {})
  assert.deepEqual(sent.map(payload => payload.revision), [2])

  const next = request(DBActions.GENERAL.FIND)
  await settle()
  reads[1].succeed()
  await next
  assert.deepEqual(sent.map(payload => payload.revision), [2, 1])
})
