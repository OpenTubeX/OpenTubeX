// @ts-check
// Every list of the app. A list keeps its data in the core, and the interface
// opens the parts of it that are on screen, so that long feeds never cross at once.
import { computed, effectScope, getCurrentScope, onScopeDispose, shallowReactive } from 'vue'
import { holdClock } from './format/clock.js'
import { formatEntry } from './format/items.js'
import { isBlockedEntry, isHiddenEntry } from './format/filters.js'
import { wantDetails } from './format/details.js'

/** The most entries that cross at once. */
export const PAGE_SIZE = 100

/**
 * @typedef {object} ListOptions
 * @property {() => any[]} items the entries in order. A `type` field, or `dataType`, tells what each is.
 * @property {import('./format/context.js').ItemContext | (() => import('./format/context.js').ItemContext)} [context]
 * @property {boolean} [filter] false when `items` already left out what the settings hide
 * @property {(entry: any, index: number) => string} [key] identifies an entry, when its type and ID do not
 * @property {() => boolean} [hasMore]
 * @property {() => Promise<unknown>} [more] loads the next page into `items`
 * @property {(entry: any, context: any, extra: { key: string, index: number, count: number }) => object | null} [format]
 * @property {boolean} [details] false when the entries need nothing from other services
 */

/**
 * @typedef {{ key: string, data: any }} Entry
 * @typedef {object} List
 * @property {string} id
 * @property {ListOptions} options
 * @property {import('vue').ComputedRef<Entry[]>} entries
 * @property {import('vue').ComputedRef<Map<string, number>>} positions of the entries, by key
 * @property {{ loading: boolean, error: string | null }} state of loading more
 * @property {() => import('./format/context.js').ItemContext} context
 * @property {() => Promise<void>} more
 * @property {() => void} restart once other items replace these, as a page still loading for these is dropped
 */

/** @type {Map<string, List>} */
const lists = shallowReactive(new Map())

/** @param {any} data */
function entryType(data) {
  return data.type ?? data.kind ?? (data.playlistName !== undefined ? 'playlist' : 'video')
}

/** @param {any} data */
function entryId(data) {
  return data.playlistItemId ?? data.queueItemId ?? data.videoId ?? data.postId ?? data._id ?? data.playlistId ??
    data.id ?? data.authorId ?? data.url ?? data.title ?? ''
}

/** @param {any} data */
function defaultKey(data) {
  const type = entryType(data)
  // Results of platforms wrap what they found.
  const inner = data.kind && data[data.kind === 'youtube' ? 'data' : data.kind]
  return inner ? `${data.kind}:${inner.platform ?? inner.feedUrl ?? ''}:${entryType(inner)}:${entryId(inner)}` : `${type}:${entryId(data)}`
}

/**
 * Adds a list, which replaces the previous one with the ID. It ends with the
 * effect scope that is active, such as the page it belongs to.
 * @param {string} id
 * @param {ListOptions} options
 */
export function createList(id, options) {
  const context = () => (typeof options.context === 'function' ? options.context() : options.context) ?? {}
  const state = shallowReactive({ loading: false, error: /** @type {string | null} */ (null) })
  const scope = getCurrentScope() ?? effectScope(true)
  const entries = scope.run(() => computed(() => {
    /** @type {Map<string, number>} */
    const used = new Map()
    const itemContext = context()
    /** @type {Entry[]} */
    const shown = []
    options.items().forEach((data, index) => {
      if (options.filter !== false && isHiddenEntry(data, itemContext)) return
      const base = options.key?.(data, index) ?? defaultKey(data)
      let repeats = used.get(base) ?? 0
      let key = base
      // An ID can itself end like the key of a repeated one, such as the address of an article.
      if (repeats > 0) do key = `${base}#${repeats++}`; while (used.has(key))
      used.set(base, Math.max(repeats, 1))
      if (key !== base) used.set(key, 1)
      shown.push({ key, data })
    })
    return shown
  }))
  const positions = scope.run(() => computed(() => new Map(entries?.value.map(({ key }, index) => [key, index]))))
  /** @type {Promise<void> | null} */
  let running = null
  let run = 0
  /** @type {List} */
  const list = {
    id,
    options,
    entries: /** @type {import('vue').ComputedRef<Entry[]>} */ (entries),
    positions: /** @type {import('vue').ComputedRef<Map<string, number>>} */ (positions),
    state,
    context,
    more() {
      if (!options.more || (running === null && options.hasMore?.() === false)) return Promise.resolve()
      running ??= (async () => {
        const current = run
        state.loading = true
        state.error = null
        try {
          await options.more?.()
        } catch (error) {
          if (current === run) state.error = error?.message || String(error)
          console.error(`Failed to load more of ${id}`, error)
        } finally {
          if (current === run) {
            state.loading = false
            running = null
          }
        }
      })()
      return running
    },
    restart() {
      run++
      running = null
      Object.assign(state, { loading: false, error: null })
    },
  }
  lists.set(id, list)
  scope.run(() => onScopeDispose(() => {
    if (lists.get(id) === list) lists.delete(id)
  }))
  return list
}

/**
 * What a page tells about its list.
 * @param {List | undefined} list
 */
export function listInfo(list) {
  if (!list) return null
  return {
    id: list.id,
    count: list.entries.value.length,
    hasMore: list.options.hasMore?.() ?? false,
    loadingMore: list.state.loading,
    error: list.state.error,
  }
}

/** @param {string} id */
export function getList(id) {
  return lists.get(id)
}

/**
 * The entry of a list that an action is for, with what surrounds it.
 * @param {{ list: string, key: string }} target
 */
export function findEntry({ list: id, key }) {
  const list = lists.get(id)
  if (!list) return null
  const entries = list.entries.value
  const index = list.positions.value.get(key)
  return index === undefined ? null : { list, index, count: entries.length, data: entries[index].data, context: list.context() }
}

/**
 * Reads a part of a list. Each entry is formatted on its own, so that a change
 * to one, such as the progress of the video that plays, does not format all of
 * them again.
 * @param {{ list: string, tab?: string, offset?: number, limit?: number }} input `tab` whose page shows the list
 */
function itemsReader({ list: id, tab, offset = 0, limit = PAGE_SIZE }) {
  /** @type {Entry[] | undefined} */
  let shown
  /** @type {import('vue').ComputedRef<any>[]} */
  let items = []
  return () => {
    const list = lists.get(id)
    if (!list) return { list: id, offset, count: 0, items: [] }
    const entries = list.entries.value
    // Stores can change an entry in place and then list it again, so nothing of the entries before stays.
    if (entries !== shown) {
      shown = entries
      const context = computed(() => ({ ...list.context(), tabId: tab }))
      items = entries.slice(offset, offset + Math.min(limit, PAGE_SIZE)).map(({ key, data }, index) => computed(() => {
        const item = (list.options.format ?? formatEntry)(data, context.value, { key, index: offset + index, count: entries.length })
        return item && isBlockedEntry(data, context.value) ? { ...item, blocked: true } : item
      }))
    }
    return { list: id, offset, count: entries.length, items: items.map(item => item.value).filter(Boolean) }
  }
}

export const listSlices = {
  /** A part of a list, formatted for display, at most 100 entries. */
  'list.items': {
    /** @param {Parameters<typeof itemsReader>[0]} input */
    open(input) {
      const release = holdClock()
      return { read: itemsReader(input), close: release }
    }
  },
}

export const listApi = {
  /** Loads the next page, also again after it failed. @param {{ list: string }} input */
  'list.more': async ({ list }) => {
    await lists.get(list)?.more()
  },
  /**
   * Loads what the entries on screen show from other services, such as DeArrow
   * titles and channel avatars. Lists ask only for what is on screen.
   * @param {{ list: string, keys: string[], incognito?: boolean }} input `incognito` when they show in such a tab,
   *   which lists that all tabs share do not know
   */
  'list.visible': ({ list: id, keys, incognito }) => {
    const list = lists.get(id)
    if (!list || list.options.details === false) return
    const context = incognito ? { ...list.context(), incognito } : list.context()
    for (const key of keys) {
      const index = list.positions.value.get(key)
      if (index !== undefined) wantDetails(list.entries.value[index].data, context)
    }
  },
}
