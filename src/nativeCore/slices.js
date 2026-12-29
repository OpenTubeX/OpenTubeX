// @ts-check
// Live parts of the store that the interface shows. The app opens a slice while
// something on screen needs it and gets its value again whenever it changes.
import store from '../renderer/store/index'
import { emit } from './transport.js'

/** Changes within this time reach the app as one update. */
const UPDATE_INTERVAL_MS = 100

/**
 * A slice that needs something while it is open, such as the page it shows.
 * @typedef {{ open: (input: any) => { read: () => unknown, close?: () => void } }} StatefulSlice
 */

/** @type {Record<string, ((input: any) => unknown) | StatefulSlice>} */
const definitions = {}
/** @type {Map<string, () => void>} stops each open slice */
const open = new Map()
/** Slices whose definition is still loading, which closing them ends. @type {Set<string>} */
const opening = new Set()
/** @type {((name: string) => Promise<void>) | null} */
let load = null

/** @param {(name: string) => Promise<void>} loadDefinition adds slices that are defined once they are needed */
export function loadSlicesWith(loadDefinition) {
  load = loadDefinition
}

/**
 * @param {Record<string, ((input: any) => unknown) | StatefulSlice>} slices each reads the store
 *   and returns plain data for the app, at most a page of a long list
 */
export function defineSlices(slices) {
  Object.assign(definitions, slices)
}

export const sliceApi = {
  /** @param {{ id: string, name: string, input?: any }} slice */
  'slice.open': async ({ id, name, input }) => {
    if (!Object.hasOwn(definitions, name) && load) {
      opening.add(id)
      await load(name)
      if (!opening.delete(id)) return
    }
    if (!Object.hasOwn(definitions, name)) throw new Error(`The core has no slice ${name}`)
    open.get(id)?.()
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer
    let sentAt = Number.NEGATIVE_INFINITY
    /** @type {unknown} */
    let latest
    /** @type {string | undefined} */
    let sentText
    const send = () => {
      timer = undefined
      // Much of the store changes without changing what the slice shows.
      const text = JSON.stringify(latest)
      // One without a value right now has nothing to show, and the app would miss the value.
      if (text === undefined || text === sentText) return
      sentText = text
      sentAt = performance.now()
      // Undefined would leave the value out, such as that of a page that just closed.
      emit('slice', { id, value: latest ?? null })
    }
    const definition = definitions[name]
    const slice = typeof definition === 'function' ? { read: () => definition(input ?? {}), close: undefined } : definition.open(input ?? {})
    const stop = store.watch(slice.read, value => {
      // JSON leaves `undefined` out
      latest = value ?? null
      timer ??= setTimeout(send, Math.max(0, sentAt + UPDATE_INTERVAL_MS - performance.now()))
    }, { immediate: true })
    open.set(id, () => {
      stop()
      clearTimeout(timer)
      open.delete(id)
      slice.close?.()
    })
  },
  /** @param {{ id: string }} slice */
  'slice.close': ({ id }) => {
    opening.delete(id)
    open.get(id)?.()
  },
}
