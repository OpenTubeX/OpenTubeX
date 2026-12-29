// @ts-check
// Captions as plain cues, which the app draws itself: YouTube's styled srv3
// captions, WebVTT and SRT.
import { parseYouTubeTimedText, toNativeWebVtt } from '../../renderer/helpers/player/youtubeTimedText.js'

/**
 * @typedef {object} CueSpan
 * @property {string} text
 * @property {true} [bold]
 * @property {true} [italic]
 * @property {true} [underline]
 * @property {string} [color] `#AARRGGBB`, without one the user's caption settings apply
 * @property {string} [background] `#AARRGGBB`
 * @property {{ type: 'raised' | 'depressed' | 'outline' | 'dropShadow', color: string }} [edge]
 * @property {string} [family] a CSS font family list
 * @property {number} [size] relative to the captions' size
 * @property {number} [start] seconds, when the words appear later than the cue
 */

/**
 * @typedef {object} CaptionCue
 * @property {number} start seconds
 * @property {number} end
 * @property {CueSpan[]} spans line breaks are part of the text
 * @property {{ left: number, top: number, width: number, height: number }} region where the cue belongs, in percent of the video
 * @property {'left' | 'center' | 'right'} align of its lines in the region
 * @property {'top' | 'center' | 'bottom'} vertical where it is in the region
 * @property {'horizontal' | 'vertical-rl' | 'vertical-lr' | 'sideways-lr'} writing
 * @property {true} [rtl]
 * @property {true} [ownBackground] its spans bring their backgrounds, so the caption settings paint none
 */

const FULL_REGION = Object.freeze({ left: 0, top: 0, width: 100, height: 100 })
/** About the height of a line of captions at the default size, in percent of the video height. */
const LINE_HEIGHT = 5.33
/** What the app keeps free at the edges of the video, see CaptionView.kt. */
const EDGE_MARGIN = 5

/** The color classes that WebVTT defines. @type {Record<string, string>} */
const CLASS_COLORS = {
  white: '#FFFFFFFF',
  lime: '#FF00FF00',
  cyan: '#FF00FFFF',
  red: '#FFFF0000',
  yellow: '#FFFFFF00',
  magenta: '#FFFF00FF',
  blue: '#FF0000FF',
  black: '#FF000000',
}

/** @param {number} value */
const hex = value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0').toUpperCase()

/**
 * A CSS color as Android reads it.
 * @param {string | null | undefined} color
 * @returns {string | undefined}
 */
function toArgb(color) {
  if (!color) return undefined
  const value = color.trim().toLowerCase()
  if (value === 'transparent') return '#00000000'
  if (CLASS_COLORS[value]) return CLASS_COLORS[value]
  const digits = /^#([\da-f]{3,8})$/.exec(value)?.[1]
  if (digits) {
    const full = digits.length <= 4 ? [...digits].map(digit => digit + digit).join('') : digits
    if (full.length === 6) return `#FF${full.toUpperCase()}`
    if (full.length === 8) return `#${full.slice(6)}${full.slice(0, 6)}`.toUpperCase()
    return undefined
  }
  const channels = /^rgba?\(([^)]*)\)$/.exec(value)?.[1].split(/[\s,/]+/).filter(Boolean)
  if (!channels || channels.length < 3) return undefined
  const [red, green, blue, alpha = '1'] = channels
  const opacity = alpha.endsWith('%') ? Number.parseFloat(alpha) / 100 : Number(alpha)
  const values = [red, green, blue].map(Number)
  return values.every(Number.isFinite) && Number.isFinite(opacity) ? `#${hex(opacity * 255)}${values.map(hex).join('')}` : undefined
}

/**
 * The edge that `getEdgeShadow` in youtubeTimedText.js drew as shadows.
 * @param {string} shadow
 * @returns {CueSpan['edge']}
 */
function toEdge(shadow) {
  if (!shadow) return undefined
  const parts = shadow.split(/,\s*(?![^(]*\))/)
  const color = toArgb(/(?:rgb\([^)]*\)|#[\da-f]+)$/i.exec(/** @type {string} */ (parts.at(-1)))?.[0]) ?? '#FF222222'
  if (parts.length === 5) return { type: 'outline', color }
  if (parts.length === 2) return { type: 'depressed', color }
  // Raised text has no blur, the third length
  const lengths = /** @type {string} */ (parts[0]).match(/[\d.-]+em/g)?.length
  return { type: lengths === 3 ? 'dropShadow' : 'raised', color }
}

/** @param {any} cue of the shared parser */
function fromTimedText(cue) {
  const { left, top, width, height } = { left: cue.region.viewportAnchorX, top: cue.region.viewportAnchorY, width: cue.region.width, height: cue.region.height }
  /** @type {CueSpan[]} */
  const spans = []
  for (const span of cue.nestedCues) {
    if (span.lineBreak) {
      const last = spans.at(-1)
      if (last) last.text += '\n'
      continue
    }
    const color = toArgb(span.color)
    const background = toArgb(span.backgroundColor)
    const edge = toEdge(span.textShadow)
    const size = Number.parseFloat(span.fontSize)
    spans.push({
      text: span.payload,
      ...(span.fontWeight >= 700 && { bold: /** @type {const} */ (true) }),
      ...(span.fontStyle === 'italic' && { italic: /** @type {const} */ (true) }),
      ...(span.textDecoration.length > 0 && { underline: /** @type {const} */ (true) }),
      ...(color && { color }),
      ...(background && { background }),
      ...(edge && { edge }),
      ...(span.fontFamily && { family: span.fontFamily }),
      ...(Number.isFinite(size) && { size }),
      ...(span.startTime > cue.startTime && { start: span.startTime }),
    })
  }
  /** @type {Record<string, CaptionCue['writing']>} */
  const writing = { 'horizontal-tb': 'horizontal', 'vertical-rl': 'vertical-rl', 'vertical-lr': 'vertical-lr', 'sideways-lr': 'sideways-lr' }
  /** @type {Record<string, CaptionCue['vertical']>} */
  const vertical = { before: 'top', center: 'center', after: 'bottom' }
  return /** @type {CaptionCue} */ ({
    start: cue.startTime,
    end: cue.endTime,
    spans,
    region: { left, top, width, height },
    align: cue.textAlign,
    vertical: vertical[cue.displayAlign],
    writing: writing[cue.writingMode],
    ...(cue.direction === 'rtl' && { rtl: true }),
    ...(cue.backgroundColor === 'transparent' && { ownBackground: true }),
  })
}

/** @param {string} time `1:02:03.456`, with a comma in SRT */
function toSeconds(time) {
  return time.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0)
}

/** @type {Record<string, string>} */
const ENTITIES = { amp: '&', lt: '<', gt: '>', nbsp: '\u00A0', lrm: '\u200E', rlm: '\u200F', quot: '"', apos: "'" }

/** @param {string} text */
const decode = text => text.replaceAll(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (entity, decimal, hexadecimal, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? entity
  const code = decimal ? Number(decimal) : Number.parseInt(hexadecimal, 16)
  return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : entity
})

/** @typedef {Omit<CueSpan, 'text' | 'start'>} SpanStyle */

/** @param {string} declarations CSS of a STYLE block @returns {SpanStyle} */
function readDeclarations(declarations) {
  const values = new Map(declarations.split(';').map(line => line.split(/:(.*)/s).slice(0, 2).map(part => part.trim().toLowerCase())).filter(pair => pair.length === 2).map(([name, value]) => [name, value]))
  const color = toArgb(values.get('color'))
  const background = toArgb(values.get('background-color') ?? values.get('background'))
  return {
    ...(color && { color }),
    ...(background && { background }),
    ...(/^(?:bold|[7-9]00)$/.test(values.get('font-weight') ?? '') && { bold: /** @type {const} */ (true) }),
    ...(values.get('font-style') === 'italic' && { italic: /** @type {const} */ (true) }),
    ...((values.get('text-decoration') ?? '').includes('underline') && { underline: /** @type {const} */ (true) }),
  }
}

/** @type {Record<string, SpanStyle>} */
const TAG_STYLES = { b: { bold: true }, i: { italic: true }, u: { underline: true } }

/**
 * @param {string} text a cue's text with its tags
 * @param {number} cueStart
 * @param {Map<string, SpanStyle>} classes
 * @returns {CueSpan[]}
 */
function readSpans(text, cueStart, classes) {
  /** @type {CueSpan[]} */
  const spans = []
  /** @type {{ tag: string, style: SpanStyle }[]} */
  const open = [{ tag: '', style: {} }]
  /** How many of each tag are open, so that closing tags without one search nothing. @type {Map<string, number>} */
  const counts = new Map()
  let start = cueStart
  for (const token of text.match(/<[^<>]*>|[^<]+|</g) ?? []) {
    if (!token.startsWith('<') || token.length === 1) {
      const span = { text: decode(token), .../** @type {any} */ (open.at(-1)).style, ...(start > cueStart && { start }) }
      if (span.text !== '') spans.push(span)
      continue
    }
    const time = /^<((?:\d+:)?\d{2}:\d{2}[.,]\d{3})>$/.exec(token)
    if (time) {
      start = toSeconds(time[1])
      continue
    }
    const closing = /^<\/\s*([a-z]+)/i.exec(token)?.[1].toLowerCase()
    if (closing) {
      if (!counts.get(closing)) continue
      let tag
      do {
        tag = /** @type {{ tag: string }} */ (open.pop()).tag
        counts.set(tag, /** @type {number} */ (counts.get(tag)) - 1)
      } while (tag !== closing)
      continue
    }
    const [, name = '', classNames = '', attributes = ''] = /^<([a-z]+)((?:\.[^\s.>]+)*)([^>]*)>$/i.exec(token) ?? []
    const tag = name.toLowerCase()
    if (!tag) continue
    if (tag === 'br') {
      spans.push({ text: '\n' })
      continue
    }
    const style = { .../** @type {any} */ (open.at(-1)).style, ...TAG_STYLES[tag] }
    for (const className of classNames.split('.').filter(Boolean)) {
      const background = /^bg_(\w+)$/.exec(className)?.[1]
      if (background && CLASS_COLORS[background]) style.background = CLASS_COLORS[background]
      else if (CLASS_COLORS[className]) style.color = CLASS_COLORS[className]
      Object.assign(style, classes.get(className))
    }
    const fontColor = tag === 'font' ? toArgb(/color\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1]) : undefined
    if (fontColor) style.color = fontColor
    open.push({ tag, style })
    counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return spans
}

/**
 * Where a WebVTT cue goes.
 * @param {string} settings such as `align:start position:10% line:84%`
 * @param {number} lineCount
 * @returns {Pick<CaptionCue, 'region' | 'align' | 'vertical' | 'writing'>}
 */
function readSettings(settings, lineCount) {
  const values = new Map(settings.trim().split(/\s+/).map(setting => /** @type {[string, string]} */ (setting.split(/:(.*)/s).slice(0, 2))))
  const percent = (/** @type {string | undefined} */ value) => value && /^-?[\d.]+%/.test(value) ? Math.max(0, Math.min(100, Number.parseFloat(value))) : null
  const alignment = values.get('align') ?? 'center'
  const align = alignment === 'start' || alignment === 'left' ? 'left' : alignment === 'end' || alignment === 'right' ? 'right' : 'center'
  const size = percent(values.get('size')) ?? 100
  const [positionValue, positionAlign] = (values.get('position') ?? '').split(',')
  const position = percent(positionValue) ?? { left: 0, center: 50, right: 100 }[align]
  const side = positionAlign === 'line-left' || positionAlign === 'start'
    ? 'left'
    : positionAlign === 'line-right' || positionAlign === 'end' ? 'right' : positionAlign === 'center' ? 'center' : align
  const left = side === 'left' ? position : side === 'right' ? position - size : position - size / 2
  const region = { ...FULL_REGION, left: Math.max(0, left), width: 0 }
  region.width = Math.min(100, left + size) - region.left

  const writing = values.get('vertical') === 'rl' ? 'vertical-rl' : values.get('vertical') === 'lr' ? 'vertical-lr' : 'horizontal'
  const [lineValue, lineAlign] = (values.get('line') ?? 'auto').split(',')
  const linePercent = percent(lineValue)
  const lineNumber = linePercent === null && /^-?\d+$/.test(lineValue) ? Number(lineValue) : null
  // At an edge, there is still room for the text
  const room = Math.min(100, EDGE_MARGIN + lineCount * LINE_HEIGHT)
  if (linePercent !== null && lineAlign === 'end') {
    return { region: { ...region, height: Math.max(room, linePercent) }, align, vertical: 'bottom', writing }
  }
  if (linePercent !== null && lineAlign === 'center') {
    const height = Math.max(room, 2 * Math.min(linePercent, 100 - linePercent))
    return { region: { ...region, top: Math.max(0, Math.min(100 - height, linePercent - height / 2)), height }, align, vertical: 'center', writing }
  }
  if (linePercent !== null) {
    const top = Math.min(100 - room, linePercent)
    return { region: { ...region, top, height: 100 - top }, align, vertical: 'top', writing }
  }
  if (lineNumber !== null && lineNumber >= 0) {
    const top = Math.min(100 - room, lineNumber * LINE_HEIGHT)
    return { region: { ...region, top, height: 100 - top }, align, vertical: 'top', writing }
  }
  const below = lineNumber === null ? 0 : Math.min(100 - room, (-lineNumber - 1) * LINE_HEIGHT)
  return { region: { ...region, height: 100 - below }, align, vertical: 'bottom', writing }
}

/**
 * @param {string} text WebVTT or SRT
 * @returns {CaptionCue[]}
 */
function parseTextCues(text) {
  /** @type {Map<string, SpanStyle>} */
  const classes = new Map()
  /** @type {CaptionCue[]} */
  const cues = []
  for (const block of text.replace(/^\uFEFF/, '').replaceAll(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)) {
    const lines = block.replace(/^\n+/, '').split('\n')
    if (lines[0].startsWith('STYLE')) {
      for (const [, selector, declarations] of block.matchAll(/::cue\(\s*[a-z]*\.([\w.-]+)\s*\)\s*\{([^{}]*)\}/gi)) {
        classes.set(/** @type {string} */ (selector.split('.').at(-1)), readDeclarations(declarations))
      }
      continue
    }
    const timing = lines.findIndex(line => line.includes('-->'))
    if (timing === -1) continue
    const match = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})(.*)$/.exec(lines[timing])
    if (!match) continue
    const start = toSeconds(match[1])
    const end = toSeconds(match[2])
    // Players of SRT files place text with tags such as `{\an8}`, which have no text of their own
    const payload = lines.slice(timing + 1).join('\n').trimEnd().replaceAll(/\{\\[^{}]*\}/g, '')
    const spans = readSpans(payload, start, classes)
    if (end <= start || spans.every(span => span.text.trim() === '')) continue
    cues.push({ start, end, spans, ...readSettings(match[3], payload.split('\n').length) })
  }
  return cues
}

/**
 * @param {string} text srv3, WebVTT or SRT
 * @returns {CaptionCue[]} sorted by their start
 */
export function parseCaptions(text) {
  const cues = /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*)?<timedtext\b/.test(text.slice(0, 256))
    ? parseYouTubeTimedText(text).map(fromTimedText)
    : parseTextCues(text.startsWith('WEBVTT') || text.startsWith('\uFEFFWEBVTT') ? toNativeWebVtt(text) : text)
  return cues.sort((first, second) => first.start - second.start)
}
