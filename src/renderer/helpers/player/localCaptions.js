/** Subtitle files that can be loaded for a video, as file picker types */
export const LOCAL_CAPTION_FILE_TYPES = Object.freeze({
  'text/vtt': '.vtt',
  'application/x-subrip': '.srt',
  'text/x-ssa': ['.ass', '.ssa'],
})

/** The MIME types Shaka's text parsers are registered for */
const MIME_TYPES_BY_EXTENSION = Object.freeze({
  vtt: 'text/vtt',
  srt: 'text/srt',
  // Converted by `normalizeLocalCaptionText`
  ass: 'text/vtt',
  ssa: 'text/vtt',
})

/** The line with the times of an SRT cue, as its text can hold arrows too */
const SRT_TIMES = /^\s*(?:\d+:)?\d+:\d+(?:[,.]\d*)?\s*-->\s*\d+:\d/

/** @param {string} fileName */
const getExtension = fileName => fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : ''

/**
 * Many subtitle files are older than UTF-8. Without a byte order mark, text that
 * isn't valid UTF-8 is most likely in the encoding of Western versions of Windows.
 * @param {Uint8Array} bytes
 */
export function decodeLocalCaption(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/**
 * Shaka's SRT parser only reads comma milliseconds and splits cues on empty lines,
 * other players also accept dot milliseconds and blank lines with spaces. It has no
 * parser for SubStation Alpha, which becomes WebVTT.
 * @param {string} fileName
 * @param {string} text
 */
export function normalizeLocalCaptionText(fileName, text) {
  const extension = getExtension(fileName)
  if (extension === 'ass' || extension === 'ssa') return ssaToWebVtt(text)
  if (extension !== 'srt') return text

  return text
    .replaceAll(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      if (line.trim() === '') {
        return ''
      }
      return SRT_TIMES.test(line) ? line.replaceAll(/(?<!\d)(\d+:\d{2})\.(\d+)/g, '$1,$2') : line
    })
    .join('\n')
}

/**
 * Creates a caption for a subtitle file the user picked, its contents are kept in a data URL so they never leave the device.
 * @param {string} fileName
 * @param {string} text
 * @param {string[]} usedLabels labels of the video's other caption tracks, the new one gets a distinct label
 * @returns {{ url: string, label: string, language: string, mimeType: string } | null} null for unsupported file types
 */
export function createLocalCaption(fileName, text, usedLabels) {
  const mimeType = MIME_TYPES_BY_EXTENSION[getExtension(fileName)]

  if (!mimeType) {
    return null
  }

  let label = fileName
  for (let copy = 2; usedLabels.includes(label); copy++) {
    label = `${fileName} (${copy})`
  }

  return {
    url: `data:${mimeType};charset=utf-8,${encodeURIComponent(text)}`,
    label,
    language: 'und',
    mimeType,
  }
}

/** @param {string} text */
const escapeVttText = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/**
 * @param {string} text times as SRT (`1:02:03,4`, some without hours) and SubStation Alpha (`1:02:03.45`) write them
 */
const toVttTimes = text => text.replaceAll(/(?:(\d{1,4}):)?(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?/g, (_, hours = '', minutes, seconds, fraction = '') =>
  `${hours.padStart(2, '0')}:${minutes.padStart(2, '0')}:${seconds}.${fraction.padEnd(3, '0')}`)

/**
 * @param {string} text of a SubStation Alpha line, with overrides such as `{\i1}`, and drawings
 *   after one with `\p1`, until the scale of `\p` is 0 again
 */
function withoutOverrides(text) {
  const parts = text.split('}')
  const rest = parts.pop()
  let spoken = ''
  let isDrawing = false
  for (const part of parts) {
    const at = part.indexOf('{')
    if (!isDrawing) spoken += at === -1 ? `${part}}` : part.slice(0, at)
    const scale = at === -1 ? undefined : /^.*\\p(\d)/.exec(part.slice(at))?.[1]
    if (scale !== undefined) isDrawing = scale !== '0'
  }
  return isDrawing ? spoken : spoken + rest
}

/**
 * The text of SubStation Alpha subtitles, without their styles and drawings.
 * @param {string} text
 */
function ssaToWebVtt(text) {
  /** @type {string[]} */
  let fields = []
  const cues = []
  for (const line of text.split(/\r\n?|\n/)) {
    const [, kind, content] = /^(Format|Dialogue):\s*(.*)$/i.exec(line) ?? []
    if (kind === undefined) continue
    const values = content.split(',')
    // The styles have a format of their own, before the one of the events
    if (kind.toLowerCase() === 'format') {
      fields = values.map(value => value.trim().toLowerCase())
      continue
    }
    const [start, end] = ['start', 'end'].map(name => toVttTimes(values[fields.indexOf(name)]?.trim() ?? ''))
    // The text comes last, as it can hold commas
    const spoken = fields.includes('text') ? values.slice(fields.indexOf('text')).join(',') : ''
    const cue = withoutOverrides(spoken).replaceAll(/\\[Nn]/g, '\n').replaceAll('\\h', '\u00A0')
      .split('\n').filter(part => part.trim() !== '').join('\n')
    if (start && end && cue) cues.push({ start, block: `${start} --> ${end}\n${escapeVttText(cue)}` })
  }
  cues.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0)
  return `WEBVTT\n\n${cues.map(({ block }) => `${block}\n\n`).join('')}`
}

/**
 * The text of a subtitle file as WebVTT, which every player reads.
 * @param {string} fileName
 * @param {string} text
 */
export function toWebVtt(fileName, text) {
  const normalized = normalizeLocalCaptionText(fileName, text)
  if (getExtension(fileName) !== 'srt') return normalized
  return `WEBVTT\n\n${normalized.replace(/^\uFEFF/, '').split('\n').map(line => SRT_TIMES.test(line)
    // Coordinates can follow, which WebVTT words differently
    ? toVttTimes(line.replace(/(-->\s*\S+).*/, '$1'))
    // SRT files use some HTML, of which WebVTT knows the character references and the same three tags
    : line.replaceAll(/\{\\[^{}]*\}|<\/?font[^<>]*>/gi, '').replaceAll(/<\/?[biu]>|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);|[&<>]/gi, match =>
        match.length === 1 ? escapeVttText(match) : match.startsWith('<') ? match.toLowerCase() : match)
  ).join('\n')}`
}

const CAPTION_URL_PREFIX = 'local-caption:'

/**
 * The subtitles of local files, by the addresses that stand in for them.
 * @type {Map<string, () => Promise<string>>}
 */
const localCaptionReaders = new Map()

/**
 * @param {() => Promise<string>} read reads the subtitles as WebVTT, once they are shown
 * @returns {string} the address, for `getLocalCaptionRequestUrl`
 */
export function addLocalCaption(read) {
  const url = CAPTION_URL_PREFIX + crypto.randomUUID()
  /** @type {Promise<string> | null} */
  let text = null
  localCaptionReaders.set(url, () => {
    text ??= read().catch(error => {
      text = null
      throw error
    })
    return text
  })
  return url
}

/** @param {string} url */
export function removeLocalCaption(url) {
  localCaptionReaders.delete(url)
}

/** @param {string} url */
export function isLocalCaptionUrl(url) {
  return url.startsWith(CAPTION_URL_PREFIX)
}

/** @param {string} url */
export async function getLocalCaptionRequestUrl(url) {
  const read = localCaptionReaders.get(url)
  if (!read) throw new Error('The file of these subtitles is closed')
  return `data:text/vtt;charset=utf-8,${encodeURIComponent(await read())}`
}
