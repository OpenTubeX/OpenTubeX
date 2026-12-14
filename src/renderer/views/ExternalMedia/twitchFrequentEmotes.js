// @ts-check

/** The emotes the user sends most, by name, which the picker and suggestions show first */
export const STORAGE_KEY = 'opentubex-twitch-frequent-emotes'
const MAX_REMEMBERED = 60

/** @type {Map<string, { count: number, last: number }> | null} */
let uses = null

// Other windows record what they send, so this one reads the uses again.
globalThis.addEventListener?.('storage', event => {
  if (event.key === STORAGE_KEY || event.key === null) uses = null
})

function read() {
  if (uses !== null) return uses
  uses = new Map()
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (Array.isArray(stored)) {
      for (const entry of stored) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && Number.isSafeInteger(entry[1]) && Number.isFinite(entry[2])) {
          uses.set(entry[0], { count: entry[1], last: entry[2] })
        }
      }
    }
  } catch {
    // Unreadable uses start over.
  }
  return uses
}

/**
 * @param {[string, { count: number, last: number }]} a
 * @param {[string, { count: number, last: number }]} b
 */
function byUse([, a], [, b]) {
  return b.count - a.count || b.last - a.last
}

/**
 * @param {string[]} names the emotes of a message the user sent
 */
export function recordTwitchEmoteUses(names) {
  if (names.length === 0) return
  // Another window may have recorded uses since they were read.
  uses = null
  const current = read()
  const now = Date.now()
  const sent = new Set(names)
  for (const name of sent) {
    const entry = current.get(name)
    current.set(name, { count: (entry?.count ?? 0) + 1, last: now })
  }
  // The least used go, but not the ones just sent, which could otherwise never count up.
  const others = [...current].filter(([name]) => !sent.has(name)).sort(byUse)
  const kept = [...[...current].filter(([name]) => sent.has(name)), ...others].slice(0, MAX_REMEMBERED).sort(byUse)
  uses = new Map(kept)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kept.map(([name, { count, last }]) => [name, count, last])))
  } catch {
    // They still count until the app closes.
  }
}

/**
 * @returns {string[]} the names of the emotes the user sends most, most used first
 */
export function getFrequentTwitchEmotes() {
  return [...read()].sort(byUse).map(([name]) => name)
}
