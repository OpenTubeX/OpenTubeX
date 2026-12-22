import { createLocalSearch, defineSearchFields, matchesLocalSearch } from './localSearch.js'
import { appendTimestamp, getYoutubeVideoShareUrl } from './share.js'

/** Longest note text, which the note prompt also enforces */
export const TIMESTAMP_NOTE_MAX_LENGTH = 5000

/**
 * @typedef {object} TimestampNote
 * @property {string} id
 * @property {string} videoId
 * @property {string} externalUrl the media URL of a video of another platform, empty for YouTube
 * @property {string} title
 * @property {string} channelName
 * @property {string} thumbnail the thumbnail of a video of another platform, empty for YouTube
 * @property {number} seconds the video time of the note
 * @property {string} text
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * @typedef {object} TimestampNoteGroup
 * @property {string} key
 * @property {string} videoId
 * @property {string} externalUrl
 * @property {string} title
 * @property {string} channelName
 * @property {string} thumbnail
 * @property {TimestampNote[]} notes ordered by their time in the video
 * @property {number} updatedAt when a note of the video was last added or edited
 * @property {number} firstCreatedAt when the first note of the video was added
 * @property {number} lastCreatedAt when the latest note of the video was added
 */

const isString = value => typeof value === 'string'
const isTime = value => Number.isFinite(value) && value >= 0

/**
 * Drops entries that aren't notes, such as ones a newer app version or a
 * damaged backup synced, so the Notes page can trust every field.
 * @param {unknown} value
 * @returns {TimestampNote[]}
 */
export function normalizeTimestampNotes(value) {
  if (!Array.isArray(value)) return []
  const ids = new Set()
  return value.filter(note => {
    if (note === null || typeof note !== 'object') return false
    const valid = isString(note.id) && note.id !== '' && !ids.has(note.id) &&
      isString(note.videoId) && isString(note.text) && isTime(note.seconds) &&
      isTime(note.createdAt) && isTime(note.updatedAt)
    if (valid) ids.add(note.id)
    return valid
  }).map(note => ({
    ...note,
    externalUrl: isString(note.externalUrl) ? note.externalUrl : '',
    title: isString(note.title) ? note.title : '',
    channelName: isString(note.channelName) ? note.channelName : '',
    thumbnail: isString(note.thumbnail) ? note.thumbnail : '',
  }))
}

/**
 * @param {object} video
 * @param {string} video.videoId
 * @param {string} [video.externalUrl]
 * @param {string} [video.title]
 * @param {string} [video.channelName]
 * @param {string} [video.thumbnail]
 * @param {number} seconds
 * @param {string} text
 * @param {number} [now]
 * @returns {TimestampNote}
 */
export function createTimestampNote(video, seconds, text, now = Date.now()) {
  const externalUrl = video.externalUrl ?? ''
  return {
    id: crypto.randomUUID(),
    videoId: video.videoId,
    externalUrl,
    title: video.title ?? '',
    channelName: video.channelName ?? '',
    // YouTube thumbnails follow the backend and thumbnail settings when shown,
    // and blob and data URLs of local files don't last
    thumbnail: externalUrl !== '' && /^https?:\/\//i.test(video.thumbnail ?? '') ? video.thumbnail : '',
    seconds: Math.max(0, Math.floor(seconds)),
    text: text.trim(),
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * A marker or note of the same video close to a new marker's moment, which a
 * repeated press would otherwise duplicate.
 * @param {TimestampNote[]} notes
 * @param {Pick<TimestampNote, 'videoId' | 'externalUrl' | 'seconds'>} marker
 * @param {number} [toleranceSeconds]
 */
export function findNearbyTimestampNote(notes, marker, toleranceSeconds = 2) {
  const key = getTimestampNoteGroupKey(marker)
  return notes.find(note => getTimestampNoteGroupKey(note) === key &&
    Math.abs(note.seconds - marker.seconds) <= toleranceSeconds) ?? null
}

/**
 * Notes of the same video share a group, also across platforms that reuse IDs.
 * @param {Pick<TimestampNote, 'videoId' | 'externalUrl'>} note
 */
export function getTimestampNoteGroupKey(note) {
  return note.externalUrl === '' ? `youtube:${note.videoId}` : `external:${note.externalUrl}`
}

/**
 * The link to the moment of a note, which other apps open too.
 * @param {Pick<TimestampNote, 'videoId' | 'externalUrl' | 'seconds'>} note
 */
export function getTimestampNoteUrl(note) {
  return appendTimestamp(note.externalUrl === '' ? getYoutubeVideoShareUrl(note.videoId) : note.externalUrl, note.seconds)
}

/**
 * The route that opens the video of a note at its moment.
 * @param {Pick<TimestampNote, 'videoId' | 'externalUrl' | 'seconds'>} note
 */
export function getTimestampNoteRoute(note) {
  const timestamp = String(note.seconds)
  return note.externalUrl === ''
    ? { path: `/watch/${note.videoId}`, query: { timestamp } }
    : { path: '/external-media', query: { url: note.externalUrl, timestamp } }
}

const NOTE_GROUP_SEARCH_FIELDS = defineSearchFields(['title', 'channelName'])
const NOTE_SEARCH_FIELDS = defineSearchFields(['text'])

/**
 * Groups notes by video, keeping only notes of the given type whose video
 * title and channel, or whose text, match the query.
 * @param {TimestampNote[]} notes
 * @param {object} [options]
 * @param {string} [options.query]
 * @param {'all' | 'notes' | 'markers'} [options.type] markers are notes without text
 * @param {'newest' | 'oldest' | 'title'} [options.sort] newest and oldest go by
 *   when the notes of a video were added
 * @param {string} [options.locale] orders titles
 * @returns {TimestampNoteGroup[]}
 */
export function groupTimestampNotes(notes, { query = '', type = 'all', sort = 'newest', locale = undefined } = {}) {
  const search = createLocalSearch(query, { locale })
  /** @type {Map<string, TimestampNoteGroup>} */
  const groups = new Map()
  /** When the notes that gave a group its title, channel and thumbnail were taken */
  const metadataTakenAt = new Map()
  for (const note of notes) {
    if ((type === 'notes' && note.text === '') || (type === 'markers' && note.text !== '')) continue
    const key = getTimestampNoteGroupKey(note)
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        videoId: note.videoId,
        externalUrl: note.externalUrl,
        title: '',
        channelName: '',
        thumbnail: '',
        notes: [],
        updatedAt: 0,
        firstCreatedAt: Infinity,
        lastCreatedAt: 0,
      }
      groups.set(key, group)
    }
    // The note taken last with a title has the video's current one, also when
    // a newer marker lacks it. Editing a note keeps the title it was taken with.
    let takenAt = metadataTakenAt.get(key)
    if (!takenAt) {
      takenAt = { title: -1, channelName: -1, thumbnail: -1 }
      metadataTakenAt.set(key, takenAt)
    }
    for (const field of /** @type {const} */ (['title', 'channelName', 'thumbnail'])) {
      if (note[field] !== '' && note.createdAt >= takenAt[field]) {
        group[field] = note[field]
        takenAt[field] = note.createdAt
      }
    }
    group.updatedAt = Math.max(group.updatedAt, note.updatedAt)
    group.firstCreatedAt = Math.min(group.firstCreatedAt, note.createdAt)
    group.lastCreatedAt = Math.max(group.lastCreatedAt, note.createdAt)
    group.notes.push(note)
  }

  const result = []
  for (const group of groups.values()) {
    if (search !== null && !matchesLocalSearch(search, group, NOTE_GROUP_SEARCH_FIELDS)) {
      group.notes = group.notes.filter(note => matchesLocalSearch(search, note, NOTE_SEARCH_FIELDS))
      if (group.notes.length === 0) continue
    }
    group.notes.sort((a, b) => a.seconds - b.seconds || a.createdAt - b.createdAt)
    result.push(group)
  }
  const titleOf = group => group.title || group.videoId
  return result.sort(sort === 'title'
    ? (a, b) => titleOf(a).localeCompare(titleOf(b), locale) || b.lastCreatedAt - a.lastCreatedAt
    : sort === 'oldest'
      ? (a, b) => a.firstCreatedAt - b.firstCreatedAt
      : (a, b) => b.lastCreatedAt - a.lastCreatedAt)
}

/**
 * A Markdown list item that links to a moment of a video, followed by the
 * note. Lines after the first are indented to stay in the list item.
 * @param {object} options
 * @param {string} options.url the video URL at that moment
 * @param {string} options.timestamp the displayed time, such as `1:02:03`
 * @param {string} options.note
 */
export function formatTimestampNote({ url, timestamp, note }) {
  // Parentheses and spaces would end the link target
  const target = escapeLinkTarget(url)
  const text = note.trim().replaceAll(/\r?\n/g, '\n  ')
  return `- [${timestamp}](${target})${text === '' ? '' : ` ${text}`}`
}

/**
 * Percent-encodes what would end a Markdown link target or escape its end,
 * such as parentheses, backslashes and line breaks.
 * @param {string} url
 */
function escapeLinkTarget(url) {
  // encodeURIComponent keeps parentheses
  return url.replaceAll(/[\s()<>\\]/g, character => ({ '(': '%28', ')': '%29' })[character] ?? encodeURIComponent(character))
}

/**
 * The notes of one video as Markdown list items.
 * @param {TimestampNote[]} notes
 * @param {(seconds: number) => string} formatTime
 */
export function formatTimestampNoteList(notes, formatTime) {
  return notes.map(note => formatTimestampNote({
    url: getTimestampNoteUrl(note),
    timestamp: formatTime(note.seconds),
    note: note.text,
  })).join('\n')
}

/**
 * Notes of several videos as Markdown, with a heading that links to each video.
 * @param {TimestampNoteGroup[]} groups
 * @param {(seconds: number) => string} formatTime
 */
export function formatTimestampNoteGroups(groups, formatTime) {
  return groups.map(group => {
    const url = group.externalUrl === '' ? getYoutubeVideoShareUrl(group.videoId) : group.externalUrl
    // Brackets would end the link text, and a backslash would escape the last one
    const title = (group.title || group.videoId).replaceAll(/[[\]\\]/g, '\\$&').replaceAll(/\s+/g, ' ')
    return `## [${title}](${escapeLinkTarget(url)})\n\n${formatTimestampNoteList(group.notes, formatTime)}\n`
  }).join('\n')
}

/**
 * The name of the Obsidian note collecting the notes of a video, which the
 * video's ID keeps apart from videos with the same title. It takes the title
 * of the video's first note, so later exports append to the same note after
 * the video is renamed. Obsidian rejects some characters in note names, and
 * names starting with a dot are hidden.
 * @param {Pick<TimestampNote, 'videoId' | 'externalUrl'>} video
 * @param {TimestampNote[]} notes all saved notes
 */
export function getObsidianNoteName(video, notes) {
  const key = getTimestampNoteGroupKey(video)
  let first = null
  for (const note of notes) {
    if (note.title !== '' && getTimestampNoteGroupKey(note) === key && (first === null || note.createdAt < first.createdAt)) first = note
  }
  const id = video.externalUrl === '' ? video.videoId : hashText(video.externalUrl)
  const name = (first?.title ?? '')
    .replaceAll(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 200)
    .trim()
  return name === '' ? id : `${name} (${id})`
}

/**
 * A short stable ID for a text, such as a URL that is too long for a name
 * (32-bit FNV-1a).
 * @param {string} text
 */
function hashText(text) {
  let hash = 0x811C9DC5
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
