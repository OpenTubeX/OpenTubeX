// @ts-check
// The pages that keep something in the core, such as a channel with the lists
// of its tabs and their continuations. The interface names each page of each
// tab, so that going back finds it as it was.
import { effectScope, shallowRef } from 'vue'
import { getAndroidAppActive } from '../../renderer/helpers/appVisibility'
import { holdClock } from '../format/clock.js'

/**
 * @typedef {object} Page
 * @property {() => unknown} state what the interface shows
 * @property {(input: any, returned: boolean) => void} [update] takes changed parameters that keep the page, such as the
 *   selected tab. The page also shows again with the same ones, `returned` when only the app was away.
 * @property {() => void} [beforeReload] forgets what a new load must not reuse
 * @property {(input: any) => boolean} [shows] whether the page already shows what another address names, such as
 *   a channel that a link was resolved to
 *
 * @typedef {{ controller: import('vue').ShallowRef<any>, scope: import('vue').EffectScope, identity: string, input: any, open: number, shown: import('vue').ShallowRef<boolean>, closedAt: number, kind: PageKind<any>, abort: AbortController }} OpenPage
 */

/**
 * @template {Page} T
 * @typedef {{ name: string, keepIdle?: boolean, identity: (input: any) => unknown, create: (input: any, page: { id: string, signal: AbortSignal, shown: import('vue').Ref<boolean> }) => T }} PageKind
 */

/**
 * Pages that no screen shows end, oldest first, above this count, or shortly after
 * if their kind has `keepIdle: false`, as opening them again costs nothing.
 */
const MAX_IDLE_PAGES = 24

/** Within this time the app has told that it went to the background, which closes its slices too. */
const LEAVE_NOTICE_MS = 1000

let appLeftAt = -Infinity
document.addEventListener('opentubex:android-app-active-change', () => {
  if (getAndroidAppActive() === false) appLeftAt = performance.now()
})

/** @type {Map<string, OpenPage>} oldest use first */
const pages = new Map()

/** @param {string} id */
function closePage(id) {
  const page = pages.get(id)
  if (!page) return
  pages.delete(id)
  page.abort.abort()
  page.scope.stop()
}

function endIdlePages() {
  const idle = [...pages].filter(([, page]) => page.open === 0)
  for (const [id] of idle.slice(0, Math.max(0, idle.length - MAX_IDLE_PAGES))) closePage(id)
}

/**
 * @param {string} id
 * @param {PageKind<any>} kind
 * @param {any} input
 * @param {import('vue').ShallowRef<boolean>} [shown]
 * @returns {OpenPage}
 */
function createPage(id, kind, input, shown = shallowRef(false)) {
  const scope = effectScope(true)
  const abort = new AbortController()
  const controller = scope.run(() => kind.create(input, { id, signal: abort.signal, shown }))
  return { controller: shallowRef(controller), scope, identity: JSON.stringify(kind.identity(input)), input, open: 0, shown, closedAt: -Infinity, kind, abort }
}

/** @param {string} id */
function reloadPage(id) {
  const page = pages.get(id)
  if (!page) return
  page.controller.value.beforeReload?.()
  page.abort.abort()
  page.scope.stop()
  const next = createPage(id, page.kind, page.input, page.shown)
  page.scope = next.scope
  page.abort = next.abort
  page.controller.value = next.controller.value
}

/**
 * Defines a kind of page and the slice that shows it. Its input names the page
 * as `page`, and `incognito` pages leave no traces.
 * @template {Page} T
 * @param {PageKind<T>} kind
 */
export function definePage(kind) {
  return {
    /** @param {{ page: string }} input @returns {T} */
    get({ page: id }) {
      const page = pages.get(id)
      if (!page || page.kind !== kind) throw new Error(`The page ${id} is not open`)
      return page.controller.value
    },
    slice: {
      /** @param {any} input */
      open(input) {
        const id = input.page
        let page = pages.get(id)
        if (page) {
          const identity = JSON.stringify(kind.identity(input))
          if (page.kind === kind && (page.identity === identity || page.controller.value.shows?.(input) === true)) {
            page.identity = identity
          } else {
            closePage(id)
            page = undefined
          }
        }
        if (page) {
          pages.delete(id)
          page.input = input
          page.controller.value.update?.(input, Math.abs(page.closedAt - appLeftAt) < LEAVE_NOTICE_MS)
        }
        const opened = page ?? createPage(id, kind, input)
        pages.set(id, opened)
        opened.open++
        opened.shown.value = true
        endIdlePages()
        const releaseClock = holdClock()
        return {
          read: () => opened.controller.value.state(),
          close() {
            releaseClock()
            opened.open--
            opened.shown.value = opened.open > 0
            opened.closedAt = performance.now()
            if (kind.keepIdle !== false) return endIdlePages()
            // Behind the system's file picker or another app, the page waits for the user to return.
            setTimeout(() => {
              if (opened.open === 0 && pages.get(id) === opened && getAndroidAppActive() !== false) closePage(id)
            }, LEAVE_NOTICE_MS)
          }
        }
      }
    }
  }
}

export const pageApi = {
  /** Loads the page again, like pulling to refresh. @param {{ page: string }} input */
  'page.reload': ({ page }) => reloadPage(page),
  /** Ends pages the user cannot return to, such as those of a closed tab, with their parts. @param {{ pages: string[] }} input */
  'page.close': ({ pages: ids }) => {
    for (const id of [...pages.keys()]) if (ids.some(closed => id === closed || id.startsWith(`${closed}/`))) closePage(id)
  },
}
