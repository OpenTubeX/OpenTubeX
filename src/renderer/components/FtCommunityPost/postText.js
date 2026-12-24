import autolinker from 'autolinker'

import { getDescriptionText } from '../../helpers/descriptionLinks'

// Posts mount again when their feed or tab does, and linking or parsing their
// text each time is costly in long feeds. Least recently used texts go first.
const MAX_CACHED_TEXTS = 200
/** @type {Map<string, { linked: string, source: string }>} */
const cache = new Map()

/**
 * The post's text with its links, and the unlinked text that translations use,
 * as Autolinker shortens link labels.
 * @param {string | undefined} text
 * @returns {{ linked: string, source: string }}
 */
export function getPostText(text) {
  if (typeof text !== 'string') {
    return { linked: autolinker.link(text), source: getDescriptionText(text ?? '') }
  }
  let entry = cache.get(text)
  if (entry) {
    cache.delete(text)
  } else {
    entry = { linked: autolinker.link(text), source: getDescriptionText(text) }
    if (cache.size >= MAX_CACHED_TEXTS) cache.delete(cache.keys().next().value)
  }
  cache.set(text, entry)
  return entry
}
