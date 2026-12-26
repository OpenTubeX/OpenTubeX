// @ts-check

/**
 * Shares the request for each key until it is `maxAge` old. Expired ones go,
 * so visiting many channels doesn't keep them all, and a failed one is tried
 * again the next time.
 * @template T
 * @param {number} maxAge in ms
 * @returns {(key: string, load: () => Promise<T>) => Promise<T>}
 */
export function createRequestCache(maxAge) {
  /** @type {Map<string, { time: number, result: Promise<T> }>} */
  const entries = new Map()

  return (key, load) => {
    const now = Date.now()
    for (const [entryKey, { time }] of entries) {
      if (now - time >= maxAge) entries.delete(entryKey)
    }
    const cached = entries.get(key)
    if (cached) return cached.result
    const entry = { time: now, result: load() }
    entries.set(key, entry)
    entry.result.catch(() => { if (entries.get(key) === entry) entries.delete(key) })
    return entry.result
  }
}
