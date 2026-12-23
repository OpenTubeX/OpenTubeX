// Community lists of AI slop channels: https://github.com/Override92/AiSList
// They are licensed CC BY-NC 4.0, so they are downloaded at runtime instead of being bundled.
export const AI_SLOP_LIST_URLS = {
  blocked: 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist_channelids.txt',
  warned: 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_warnlist_channelids.txt',
}

export const AI_SLOP_LIST_MAX_AGE_MS = 24 * 60 * 60 * 1000

const CACHE_KEY = 'aiSlopChannelIds'
// Earlier versions cached the lists of channel handles
const LEGACY_CACHE_KEY = 'aiSlopList'
const CHANNEL_ID_REGEX = /^UC[\w-]{22}$/

/**
 * @param {string} text
 * @returns {string[]} channel IDs
 */
export function parseAiSlopList(text) {
  const entries = []

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()

    if (CHANNEL_ID_REGEX.test(line)) {
      entries.push(line)
    }
  }

  return entries
}

/**
 * Collaboration videos match when any of their channels is on the list.
 * @param {Set<string>} entries
 * @param {{ authorId?: string | null, collaborators?: { id: string }[] }} video
 */
export function isOnAiSlopList(entries, { authorId, collaborators }) {
  if (entries.size === 0) {
    return false
  }

  return (authorId != null && entries.has(authorId)) ||
    (collaborators?.some(({ id }) => entries.has(id)) ?? false)
}

/**
 * @returns {{ fetchedAt: number, blocked: string[], warned: string[] } | null}
 */
export function loadCachedAiSlopList() {
  try {
    localStorage.removeItem(LEGACY_CACHE_KEY)

    const cached = localStorage.getItem(CACHE_KEY)

    if (cached === null) {
      return null
    }

    const { fetchedAt, blocked, warned } = JSON.parse(cached)

    if (typeof fetchedAt !== 'number' || typeof blocked !== 'string' || typeof warned !== 'string') {
      return null
    }

    return {
      fetchedAt,
      blocked: blocked === '' ? [] : blocked.split('\n'),
      warned: warned === '' ? [] : warned.split('\n'),
    }
  } catch {
    return null
  }
}

/**
 * @param {{ fetchedAt: number, blocked: string[], warned: string[] }} lists
 */
export function saveCachedAiSlopList({ fetchedAt, blocked, warned }) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      fetchedAt,
      blocked: blocked.join('\n'),
      warned: warned.join('\n'),
    }))
  } catch (error) {
    console.error('Failed to cache the AiSList channel lists', error)
  }
}

export function removeCachedAiSlopList() {
  try {
    localStorage.removeItem(CACHE_KEY)
    localStorage.removeItem(LEGACY_CACHE_KEY)
  } catch (error) {
    console.error('Failed to remove the cached AiSList channel lists', error)
  }
}
