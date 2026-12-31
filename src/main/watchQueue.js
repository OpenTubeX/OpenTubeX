// @ts-check
import { createWatchQueueState, watchQueueMutations, PERSISTED_MUTATIONS } from '../watchQueue.js'
import { createSerialQueue } from '../serialQueue.js'
import { readJsonState } from './readJsonState.js'
import { writeFileAtomic } from './writeFileAtomic.js'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** @typedef {{ items: object[], revision: number }} WatchQueueSnapshot */

// All Electron windows share one queue. Main applies every operation in
// order, so delayed renderer updates cannot overwrite changes.
/**
 * @param {{ read: () => Promise<unknown>, write: (items: object[]) => Promise<void> }} storage
 * @returns {(request: any) => Promise<WatchQueueSnapshot>}
 */
export function createSharedWatchQueue(storage) {
  let state
  let revision = 0
  const enqueue = createSerialQueue()
  const apply = async request => {
    if (!state) {
      const restoredState = createWatchQueueState()
      watchQueueMutations.restoreWatchQueue(restoredState, await storage.read())
      state = restoredState
    }
    if (PERSISTED_MUTATIONS.has(request.type)) {
      // Mutations only add, remove and reorder items and never edit one, so
      // the previous order is enough to detect changes and roll them back.
      const previousItems = state.items.slice()
      watchQueueMutations[request.type](state, request.payload)
      // Every window forwards shared events such as download removals.
      // Only the first one changes the queue, so skip the others.
      if (state.items.length !== previousItems.length || state.items.some((item, index) => item !== previousItems[index])) {
        revision++
        try {
          await storage.write(state.items)
        } catch (error) {
          state.items = previousItems
          console.warn('Could not save the watch queue', error)
        }
      }
    }
    // IPC serializes the reply, so it only needs the current order.
    return { items: state.items.slice(), revision }
  }
  return request => enqueue(() => apply(request))
}

/**
 * One queue for the shared data and one for each separate profile, each in
 * its own file in `directory`.
 * @param {string} directory
 * @param {(scope: string) => string} scopeFilePrefix the file name prefix of a separate profile's data
 * @returns {{
 *   update: (request: any, scope?: string | null) => Promise<WatchQueueSnapshot>,
 *   settled: () => Promise<unknown>,
 *   readAll: () => Promise<object[]>,
 *   forget: (scope: string) => Promise<void>,
 * }}
 */
export function createScopedFileWatchQueues(directory, scopeFilePrefix) {
  /** @type {Map<string | null, ReturnType<typeof createFileWatchQueue>>} */
  const queues = new Map()
  const filename = scope => join(directory, scope === null ? 'watch-queue.json' : `${scopeFilePrefix(scope)}-watch-queue.json`)
  const queue = scope => {
    let update = queues.get(scope)
    if (!update) {
      update = createFileWatchQueue(filename(scope))
      queues.set(scope, update)
    }
    return update
  }
  // Queue requests run in order, so a read waits for pending queue writes.
  const settled = () => Promise.all([queue(null), ...queues.values()].map(update => update({})))
  return {
    update: (request, scope = null) => queue(scope)(request),
    settled,
    // Also the items of profiles that no window has shown yet
    async readAll() {
      await settled()
      const names = (await readdir(directory)).filter(name => /(?:^|-)watch-queue\.json$/.test(name))
      return (await Promise.all(names.map(async name => (await readJsonState(join(directory, name), 'watch queue', Array.isArray)) ?? []))).flat()
    },
    async forget(scope) {
      const update = queues.get(scope)
      queues.delete(scope)
      await update?.({})
      await rm(filename(scope), { force: true })
    },
  }
}

export function createFileWatchQueue(filename) {
  return createSharedWatchQueue({
    // Starting empty after corruption keeps every request from retrying the
    // read, which would leave the queue unusable until the file is deleted.
    read: async () => (await readJsonState(filename, 'watch queue', Array.isArray)) ?? [],
    write: items => writeFileAtomic(filename, JSON.stringify(items))
  })
}
