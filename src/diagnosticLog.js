// Recent console output kept in memory for diagnostic reports. Values are
// redacted when they are recorded, so private data never sits in the buffer.

export const DIAGNOSTIC_LOG_LEVELS = ['debug', 'log', 'info', 'warn', 'error']
export const DIAGNOSTIC_LOG_LIMIT = 500
export const DIAGNOSTIC_ENTRY_MAX_LENGTH = 4000
// Redaction runs on the thread that logged, so it only sees what can be kept
// plus room for redactions that shorten the text
const REDACTION_INPUT_MAX_LENGTH = DIAGNOSTIC_ENTRY_MAX_LENGTH * 2

const MAX_DEPTH = 4
const MAX_ITEMS = 25
const MAX_STRING_LENGTH = 2000
const REDACTED = '<redacted>'

const SENSITIVE_KEY = /^(?:authorization|cookies?|set-cookie|password|passphrase|secret|signature|sig|sapisid|visitor[_-]?(?:data|id)|.*(?:token|secret|password|api[_-]?key|cookie)s?)$/i
// Names only start where a run of name characters starts. Starting inside a
// long hyphenated run would retry the run from every position. Quotes may be
// escaped by up to three levels of JSON nested in logged strings.
const SENSITIVE_ASSIGNMENT = /(\\{0,3}["']?)(?<![\w-])(authorization|cookies?|set-cookie|password|passphrase|secret|signature|sig|sapisid|visitor[_-]?(?:data|id)|[\w-]*(?:token|secret|password|api[_-]?key))\1(\s*[:=]\s*)(?:\\{1,3}"[^"]*"|"[^"]*"|'[^']*'|[^\s,;&}\]]+)/gi
// Brackets are valid URL characters (IPv6 hosts, `filters[]=` queries), so a
// match only ends at whitespace or quotes and loses unbalanced closers later
const URL_PATTERN = /\b(?:https?|wss?|socks(?:4a?|5h?)|file|app|capacitor):\/\/[^\s"'<>]+/gi
const CLOSING_BRACKETS = { ')': '(', ']': '[', '}': '{' }
const IPV4_PATTERN = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/g
const IPV6_PATTERN = /(?<![\w:])(?:(?:[\da-f]{1,4}:){3,7}[\da-f]{1,4}|(?:[\da-f]{1,4}:){1,6}:(?:[\da-f]{1,4}(?::[\da-f]{1,4})*)?|::[\da-f]{1,4}(?::[\da-f]{1,4}){0,6})(?![\w:])/gi
const EMAIL_PATTERN = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g
// Windows user folders can contain spaces, so a name continues past spaces when the path does
const HOME_DIRECTORY_PATTERN = /(\/home\/|\/Users\/|[A-Z]:\\{1,2}Users\\{1,2})(?:[^/\\\s"':]+(?: +[^/\\\s"':]+)*(?=[/\\])|[^/\\\s"']+)/gi
// googlevideo hosts name the CDN node closest to the user
const GOOGLEVIDEO_NODE_PATTERN = /\brr\d+---sn-[\da-z-]+\.googlevideo\.com\b/gi
// Long opaque path segments are usually tokens, signatures or session IDs
const OPAQUE_PATH_SEGMENT = /^[\w%=.~-]{40,}$/
// Video, channel and playlist IDs and channel handles show what the user
// watched. Words, even long ones like `performance`, have no digits or capitals.
const MEDIA_ID_PATH_SEGMENT = /^(?:(?=[\w-]*[\dA-Z])[\w-]{11,}|@.+)$/
// Segments followed by an ID or name, which can be all lowercase, like
// `/vi/<video ID>/` or `/api/v1/channels/<channel ID>`
const MEDIA_ID_PARENT_SEGMENTS = new Set(['vi', 'vi_webp', 'shorts', 'embed', 'live', 'v', 'channel', 'c', 'user', 'videos', 'channels', 'playlists', 'comments', 'captions', 'storyboards', 'post'])
// The app's routes live in the hash, like `#/watch/<id>`. Only their name is
// kept, since the rest can be a search, a handle or an ID.
const APP_PROTOCOLS = ['app:', 'capacitor:']

/**
 * @param {string} path
 * @returns {string}
 */
function redactPath(path) {
  const segments = path.split('/')
  return segments
    .map((segment, index) => {
      // Handles can be percent-encoded, like `%40name`
      let decoded = segment
      try {
        decoded = decodeURIComponent(segment)
      } catch {}
      return OPAQUE_PATH_SEGMENT.test(segment) || MEDIA_ID_PATH_SEGMENT.test(decoded) ||
        (segment !== '' && MEDIA_ID_PARENT_SEGMENTS.has(segments[index - 1]?.toLowerCase()))
        ? REDACTED
        : segment
    })
    .join('/')
}

function redactUrl(match) {
  // Keep sentence punctuation and closing brackets that surround the URL
  const counts = {}
  for (const character of match) {
    if ('()[]{}'.includes(character)) counts[character] = (counts[character] ?? 0) + 1
  }
  let end = match.length
  for (;;) {
    const last = match[end - 1]
    if ('.,;:!?'.includes(last)) {
      end--
    } else if (last in CLOSING_BRACKETS && counts[last] > (counts[CLOSING_BRACKETS[last]] ?? 0)) {
      counts[last]--
      end--
    } else {
      break
    }
  }
  const value = match.slice(0, end)
  const trailing = match.slice(end)
  let url
  try {
    url = new URL(value)
  } catch {
    return `<url>${trailing}`
  }
  const path = redactPath(url.pathname)
  const query = url.search ? `?${REDACTED}` : ''
  let hash = url.hash ? `#${REDACTED}` : ''
  if (APP_PROTOCOLS.includes(url.protocol) && url.hash.startsWith('#/')) {
    const [, name, rest] = url.hash.match(/^#\/([^/?]*)(.*)$/)
    hash = `#/${name}${rest ? `/${REDACTED}` : ''}`
  }
  const origin = url.protocol === 'file:' ? 'file://' : `${url.protocol}//${url.host}`
  return `${origin}${path}${query}${hash}${trailing}`
}

/**
 * Removes credentials, URL parameters and data that identifies the user or
 * their network from free-form log text.
 * @param {string} text
 * @returns {string}
 */
export function redactDiagnosticText(text) {
  return text
    .replaceAll(URL_PATTERN, redactUrl)
    .replaceAll(/\b(authorization|cookie|set-cookie)(\s*:\s*)(?!<redacted>)(?=\S)[^\r\n"]+/gi, `$1$2${REDACTED}`)
    .replaceAll(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, `$1 ${REDACTED}`)
    .replaceAll(SENSITIVE_ASSIGNMENT, `$1$2$1$3${REDACTED}`)
    .replaceAll(GOOGLEVIDEO_NODE_PATTERN, '<node>.googlevideo.com')
    .replaceAll(EMAIL_PATTERN, '<email>')
    .replaceAll(IPV4_PATTERN, address => address.startsWith('127.') ? address : '<ip>')
    .replaceAll(IPV6_PATTERN, address => address === '::1' ? address : '<ip>')
    .replaceAll(HOME_DIRECTORY_PATTERN, '$1<user>')
}

function truncate(text, maxLength) {
  return text.length > maxLength ? `${text.slice(0, maxLength)}… (${text.length - maxLength} more characters)` : text
}

function serialize(value, depth, seen) {
  if (value === null || value === undefined) return String(value)
  switch (typeof value) {
    case 'string':
      return depth === 0 ? value : JSON.stringify(truncate(value, MAX_STRING_LENGTH))
    case 'number':
    case 'boolean':
    case 'symbol':
      return String(value)
    case 'bigint':
      return `${value}n`
    case 'function':
      return `[Function${value.name ? ` ${value.name}` : ''}]`
  }

  if (seen.has(value)) return '[Circular]'
  if (ArrayBuffer.isView(value)) return `${value.constructor.name}(${value.length ?? value.byteLength})`
  if (value instanceof ArrayBuffer) return `ArrayBuffer(${value.byteLength})`
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()
  if (value instanceof RegExp) return String(value)
  if (typeof Element !== 'undefined' && value instanceof Element) return `<${value.tagName.toLowerCase()}>`
  if (typeof Blob !== 'undefined' && value instanceof Blob) return `Blob(${value.size}, ${value.type || 'unknown type'})`

  seen.add(value)
  try {
    if (value instanceof Error) {
      // Stacks are only useful at the top level; nested errors keep their message
      const header = depth === 0 && value.stack?.includes(value.message) ? value.stack : `${value.name}: ${value.message}`
      if (depth >= MAX_DEPTH) return header
      const { entries, total } = ownEntries(value, ['stack', 'message'])
      // The cause option of the Error constructor adds a non-enumerable property
      if (value.cause !== undefined && !entries.some(([key]) => key === 'cause') && entries.length < MAX_ITEMS) entries.push(['cause', value.cause])
      if (entries.length === 0) return header
      return `${header} ${serializeEntries(entries, depth, seen, '{', '}', Math.max(total, entries.length))}`
    }
    if (depth >= MAX_DEPTH) return Array.isArray(value) ? '[Array]' : '[Object]'
    if (Array.isArray(value)) return serializeList(value, depth, seen)
    if (value instanceof Map) return `Map(${value.size}) ${serializeEntries(firstItems(value), depth, seen, '{', '}', value.size)}`
    if (value instanceof Set) return `Set(${value.size}) ${serializeList(firstItems(value), depth, seen, value.size)}`
    const { entries, total } = ownEntries(value)
    const name = value.constructor?.name
    const prefix = name && name !== 'Object' ? `${name} ` : ''
    return `${prefix}${serializeEntries(entries, depth, seen, '{', '}', total)}`
  } catch {
    return '[Unserializable]'
  } finally {
    seen.delete(value)
  }
}

// Only read the items that are kept, so huge collections and objects with
// expensive getters cost no more than small ones
function ownEntries(value, skippedKeys = []) {
  const entries = []
  for (const key in value) {
    if (!Object.hasOwn(value, key) || skippedKeys.includes(key)) continue
    // An unknown total is reported as more without counting the rest
    if (entries.length === MAX_ITEMS) return { entries, total: Infinity }
    entries.push([key, value[key]])
  }
  return { entries, total: entries.length }
}

function firstItems(iterable) {
  const items = []
  for (const item of iterable) {
    if (items.length === MAX_ITEMS) break
    items.push(item)
  }
  return items
}

function moreItems(total, shown) {
  if (total <= shown) return []
  return [total === Infinity ? '… more' : `… ${total - shown} more`]
}

function serializeList(items, depth, seen, total = items.length) {
  const values = items.slice(0, MAX_ITEMS).map(item => serialize(item, depth + 1, seen))
  values.push(...moreItems(total, values.length))
  return `[${values.join(', ')}]`
}

function serializeEntries(entries, depth, seen, open, close, total = entries.length) {
  const values = entries.map(([key, child]) => {
    const name = typeof key === 'string' ? key : serialize(key, depth + 1, seen)
    return `${name}: ${SENSITIVE_KEY.test(name) ? REDACTED : serialize(child, depth + 1, seen)}`
  })
  values.push(...moreItems(total, entries.length))
  return `${open}${values.join(', ')}${close}`
}

function endsWithSensitiveLabel(text) {
  const label = /([\w-]+)\s*[:=]?\s*$/.exec(text)?.[1]
  return label !== undefined && SENSITIVE_KEY.test(label)
}

/**
 * Formats console arguments like the console does, including `%s`-style
 * substitutions, and redacts the result.
 * @param {unknown[]} args
 * @returns {string}
 */
export function formatDiagnosticMessage(args) {
  const values = [...args]
  const parts = []
  if (typeof values[0] === 'string' && values[0].includes('%')) {
    const format = values.shift()
    parts.push(format.replaceAll(/%([sdifoOc%])/g, (match, type, offset) => {
      if (type === '%') return '%'
      if (values.length === 0) return match
      const value = values.shift()
      if (type === 'c') return ''
      // `console.log('Using token %s', token)`
      if (endsWithSensitiveLabel(format.slice(Math.max(0, offset - 100), offset))) return REDACTED
      if (type === 'd' || type === 'i') return String(Number.parseInt(value))
      if (type === 'f') return String(Number(value))
      return serialize(value, type === 's' ? 0 : 1, new WeakSet())
    }))
  }
  // `console.log('Cookie', document.cookie)`
  let afterLabel = false
  for (const value of values) {
    parts.push(afterLabel ? REDACTED : serialize(value, 0, new WeakSet()))
    afterLabel = typeof value === 'string' && value.length <= 100 && /^\s*[\w-]+\s*[:=]?\s*$/.test(value) && endsWithSensitiveLabel(value)
  }
  const text = parts.join(' ')
  const redacted = redactDiagnosticText(text.slice(0, REDACTION_INPUT_MAX_LENGTH))
  const omitted = Math.max(0, redacted.length - DIAGNOSTIC_ENTRY_MAX_LENGTH) + Math.max(0, text.length - REDACTION_INPUT_MAX_LENGTH)
  return omitted > 0
    ? `${redacted.slice(0, DIAGNOSTIC_ENTRY_MAX_LENGTH)}… (${omitted} more characters)`
    : redacted
}

/**
 * @typedef {object} DiagnosticLogEntry
 * @property {number} time
 * @property {string} level
 * @property {string} source
 * @property {string} message
 */

/**
 * @param {string} level
 * @param {string} source
 * @param {unknown[]} args
 * @returns {DiagnosticLogEntry}
 */
export function createDiagnosticEntry(level, source, args) {
  return { time: Date.now(), level, source, message: formatDiagnosticMessage(args) }
}

/**
 * @param {number} [limit]
 */
export function createDiagnosticLog(limit = DIAGNOSTIC_LOG_LIMIT) {
  /** @type {DiagnosticLogEntry[]} */
  let entries = []
  return {
    /** @param {DiagnosticLogEntry} entry */
    add(entry) {
      entries.push(entry)
      if (entries.length > limit) entries = entries.slice(-limit)
    },
    entries: () => [...entries],
    clear() {
      entries = []
    },
  }
}

/**
 * Records every console call through `onEntry` after it reaches the original
 * console. Logging from inside `onEntry` is not recorded again.
 * @param {Console} target
 * @param {(level: string, args: unknown[]) => void} onEntry
 * @returns {() => void} Restores the original console methods
 */
export function captureConsole(target, onEntry) {
  let recording = false
  const originals = DIAGNOSTIC_LOG_LEVELS.map(level => [level, target[level]])
  for (const [level, original] of originals) {
    target[level] = (...args) => {
      original.apply(target, args)
      if (recording) return
      recording = true
      try {
        onEntry(level, args)
      } catch {
        // Diagnostics must never break the code that logged
      } finally {
        recording = false
      }
    }
  }
  return () => {
    for (const [level, original] of originals) target[level] = original
  }
}

/**
 * @param {DiagnosticLogEntry} entry
 * @returns {string}
 */
export function formatDiagnosticEntry(entry) {
  return `${new Date(entry.time).toISOString()} ${entry.level.toUpperCase().padEnd(5)} [${entry.source}] ${entry.message}`
}
