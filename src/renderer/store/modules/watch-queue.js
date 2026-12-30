import { createWatchQueueState, watchQueueGetters, watchQueueMutations, PERSISTED_MUTATIONS } from '../../../watchQueue.js'
import { createBrowserWatchQueue } from '../../helpers/browserWatchQueue.js'

export { createWatchQueueState, watchQueueGetters, watchQueueMutations, PERSISTED_MUTATIONS }

export const STORAGE_KEY = 'opentubex-watch-queue'

/** @param {string | null} scope */
function storageKey(scope) {
  return scope === null ? STORAGE_KEY : `${STORAGE_KEY}:${scope}`
}

/** Switches the queue to that of a data scope, see `getDataScope` */
let switchScope = async (_scope) => {}
/** Deletes a separate profile's queue */
let forgetScope = async (_scope) => {}

export function forgetWatchQueueScope(scope) {
  return forgetScope(scope)
}

export function persistWatchQueue(store, storage, sharedQueue) {
  if (!sharedQueue) {
    if (process.env.IS_ELECTRON) sharedQueue = window.ftElectron.watchQueue
    else if (!process.env.IS_CAPACITOR && typeof indexedDB !== 'undefined') sharedQueue = createBrowserWatchQueue()
  }
  /** Each separate profile has its own queue */
  let scope = null
  const readStoredItems = () => {
    try {
      storage ??= localStorage
      return JSON.parse(storage.getItem(storageKey(scope)) ?? '[]')
    } catch (error) {
      console.warn('Could not restore the watch queue', error)
      return []
    }
  }

  let latest = { revision: -1, items: [] }
  const pending = []
  const applySharedQueue = (snapshot, settled = false) => {
    // Other windows and tabs can show another profile's queue.
    if ((snapshot.scope ?? null) !== scope) return
    if (snapshot.revision > latest.revision) latest = snapshot
    else if (!settled) return
    // Keep local edits visible until their transactions commit, including
    // when an earlier reply or another tab's update arrives in the meantime.
    // Mutations never edit an item, so the snapshot's items can be shared.
    const state = { items: latest.items.slice() }
    for (const request of pending) {
      if (PERSISTED_MUTATIONS.has(request.type)) watchQueueMutations[request.type](state, request.payload)
    }
    // The shared queue doesn't know the items that only this page has, which keep their place
    for (const [index, item] of store.getters.getWatchQueue.entries()) {
      if (item.unsaved) state.items.splice(index, 0, item)
    }
    // An item never changes after it is queued, so keep the current object
    // for each ID. Its card then only updates if the item itself is new.
    const current = store.getters.getWatchQueue
    const currentItems = new Map(current.map(item => [item.queueItemId, item]))
    const items = state.items.map(item => currentItems.get(item.queueItemId) ?? item)
    if (items.length !== current.length || items.some((item, index) => item !== current[index])) {
      store.commit('setWatchQueue', items)
    }
  }
  const updateSharedQueue = request => {
    const requestScope = scope
    const result = sharedQueue.update(request, requestScope)
    if (result instanceof Promise) {
      pending.push(request)
      // After a profile switch, the pending list and queue are another profile's.
      const settle = () => {
        if (scope !== requestScope) return false
        const index = pending.indexOf(request)
        if (index !== -1) pending.splice(index, 1)
        return true
      }
      // Resolves once the queue shows the result.
      return result.then(snapshot => {
        if (settle()) applySharedQueue(snapshot, true)
      }).catch(error => {
        if (settle()) applySharedQueue({ ...latest, scope }, true)
        console.warn('Could not persist the watch queue', error)
      })
    } else applySharedQueue(result)
  }
  // Removals only reach the queue shown at the time, so another profile's
  // queue can still hold a deleted download when it is shown again.
  const pruneRemovedDownloads = () => {
    const downloads = store.state.downloads
    if (!downloads?.ytDlpDownloadsLoaded) return
    const removedIds = new Set(store.getters.getWatchQueue
      .map(item => item.route?.query?.downloadId)
      .filter(id => typeof id === 'string' && !Object.hasOwn(downloads.ytDlpDownloads, id)))
    for (const id of removedIds) store.commit('removeYtDlpDownload', Number(id))
  }
  const restore = () => {
    if (sharedQueue) {
      try {
        return updateSharedQueue({})
      } catch (error) {
        console.warn('Could not restore the watch queue', error)
      }
    } else {
      store.commit('restoreWatchQueue', readStoredItems())
    }
  }
  if (sharedQueue) sharedQueue.onUpdated(applySharedQueue)
  Promise.resolve(restore()).then(pruneRemovedDownloads)
  store.watch(state => state.downloads?.ytDlpDownloadsLoaded, pruneRemovedDownloads)

  switchScope = async (nextScope) => {
    // Snapshots of the shared queue carry a null scope.
    nextScope ??= null
    if (nextScope === scope) return
    scope = nextScope
    latest = { revision: -1, items: [] }
    // Requests made before the switch keep their own scope.
    pending.length = 0
    store.commit('setWatchQueue', [])
    await restore()
    if (scope === nextScope) pruneRemovedDownloads()
  }
  forgetScope = async (forgottenScope) => {
    // Electron deletes the queue file with the profile's other data.
    if (process.env.IS_ELECTRON) return
    if (sharedQueue) await sharedQueue.forget?.(forgottenScope)
    else {
      try {
        storage ??= localStorage
        storage.removeItem(storageKey(forgottenScope))
      } catch (error) {
        console.warn('Could not delete the watch queue', error)
      }
    }
  }

  store.subscribe((mutation, state) => {
    if (!PERSISTED_MUTATIONS.has(mutation.type)) return
    try {
      if (sharedQueue) {
        const { items } = state.watchQueue
        let payload = mutation.payload
        if (mutation.type === 'addVideoToWatchQueue') {
          if (payload.video.unsaved) return
          payload = { ...payload, queueItemId: items[payload.playNext ? 0 : items.length - 1].queueItemId }
        } else if (mutation.type === 'addVideosToWatchQueue') {
          // All of them are, or none
          if (payload.videos.some(video => video.unsaved)) return
          const start = payload.playNext ? 0 : items.length - payload.videos.length
          payload = { queueItemIds: items.slice(start, start + payload.videos.length).map(item => item.queueItemId), ...payload }
        } else if (mutation.type === 'moveVideoInWatchQueue') {
          const shared = items.filter(item => !item.unsaved)
          const index = shared.findIndex(item => item.queueItemId === payload.queueItemId)
          if (index === -1) return
          // The shared queue doesn't know an unsaved target, so the new neighbor among the shared items replaces it
          if (!shared.some(item => item.queueItemId === payload.targetQueueItemId)) {
            const next = shared[index + 1]
            const neighbor = next ?? shared[index - 1]
            if (neighbor === undefined) return
            payload = { queueItemId: payload.queueItemId, targetQueueItemId: neighbor.queueItemId, after: next === undefined }
          }
        }
        updateSharedQueue(JSON.parse(JSON.stringify({ type: mutation.type, payload })))
        return
      }
      storage ??= localStorage
      storage.setItem(storageKey(scope), JSON.stringify(state.watchQueue.items.filter(item => !item.unsaved)))
    } catch (error) {
      console.warn('Could not save the watch queue', error)
    }
  })
}

export default {
  state: () => ({
    ...createWatchQueueState(),
    // The item this window last opened from the queue, until the page that plays it loads.
    // Not shared with other windows.
    playedVideo: null
  }),
  getters: watchQueueGetters,
  mutations: {
    ...watchQueueMutations,
    setPlayedQueueVideo(state, video) {
      state.playedVideo = video
    }
  },
  actions: {
    loadWatchQueueScope(_context, scope) {
      return switchScope(scope)
    },
  },
}
