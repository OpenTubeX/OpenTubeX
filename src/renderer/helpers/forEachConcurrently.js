// @ts-check

import { createSlots, mapConcurrently } from './concurrent-map.js'

/**
 * Runs the task for every value until the signal aborts, at most `limit` at a
 * time, and at most `perGroup` at a time for the values of one group, so that
 * a slow group, such as an unresponsive server, holds up only its own values.
 * @template T
 * @param {T[]} values
 * @param {AbortSignal} signal
 * @param {(value: T) => Promise<void>} task
 * @param {{ limit: number, perGroup: number, group: (value: T) => string }} options
 */
export async function forEachConcurrently(values, signal, task, { limit, perGroup, group }) {
  /** @type {Map<string, T[]>} */
  const groups = new Map()
  for (const value of values) {
    const key = group(value)
    const members = groups.get(key)
    if (members) members.push(value)
    else groups.set(key, [value])
  }

  const slots = createSlots(limit)
  await Promise.all([...groups.values()].map(members => mapConcurrently(members, perGroup, value => slots.run(async () => {
    if (!signal.aborted) await task(value)
  }))))
}
