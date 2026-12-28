import shaka from 'shaka-player'

import { CAPTION_FONT_FAMILIES } from './caption-settings.js'

/*
  YouTube styles uploaded captions in its own format, srv3 ("YouTube Timed Text"): pens color,
  size and outline spans, window positions anchor paragraphs anywhere on the video, and window
  styles justify and orient them. Its WebVTT export keeps only the text colors, in a header block
  Shaka doesn't read, puts the spaces between differently colored words in spans of their own,
  which Shaka drops, and replaces the positions with ones that move centered captions to the side.
  Its WebVTT of automatic captions also keeps each line until the next one starts, however long
  nobody speaks, while srv3 says when the line ends.
  So captions are loaded as srv3 and parsed here, like YouTube's player renders them.

  Attributes of the format (https://github.com/arcusmaximus/YTSubConverter/blob/master/ytt.ytt):
  - pen: b, i, u (bold, italic, underline), fc/fo (text color and opacity), bc/bo (background),
    et/ec (edge type and color), fs (font), sz (size)
  - window position (wp): ap (anchor point, 0-8 from top left to bottom right), ah/av (position)
  - window style (ws): ju (justification), pd/sd (print and scroll direction)
  - paragraph (p): t/d (start and duration in ms), p/wp/ws (pen, position and style ids), with
    text and spans (s) that may name their own pen and start t ms after the paragraph
  - window (w): the lines of automatic captions name one (w) that scrolls two lines at the bottom
    left. Each line lasts until it scrolls out, so showing them as captions of their own at the
    bottom center, where all captions without a position are, looks the same.
*/

/** YouTube's player keeps windows 2% away from the edges of the video, see `toVideoPercentage`. */
const VIDEO_MARGIN = 2

/** Opacities are 0-255, YouTube's default background is `#080808` at 75%. */
const DEFAULT_BACKGROUND_COLOR = '#080808'
const DEFAULT_BACKGROUND_OPACITY = 0.75
const DEFAULT_BACKGROUND = 'rgb(8 8 8 / 0.75)'
/** YouTube's default edge color, also when the text has its own color */
const DEFAULT_EDGE_COLOR = '#222222'

/** The fonts of YouTube's player, the default ones (0 and 4) are the app font */
const FONT_FAMILIES = Object.freeze({
  1: CAPTION_FONT_FAMILIES.MONOSPACED_SERIF,
  2: CAPTION_FONT_FAMILIES.PROPORTIONAL_SERIF,
  3: CAPTION_FONT_FAMILIES.MONOSPACED_SANS_SERIF,
  5: '"Comic Sans MS", Impact, Handlee, fantasy',
  6: '"Monotype Corsiva", "URW Chancery L", "Apple Chancery", "Dancing Script", cursive',
  7: '"Carrois Gothic SC", "Marcellus SC", sans-serif',
})

/**
 * YouTube's edge types, which are Shaka's character edge styles (see its text displayer), in
 * 1/32 of the font size.
 * @param {number} edgeType
 * @param {string} color
 * @returns {string}
 */
function getEdgeShadow(edgeType, color) {
  const unit = value => `${value / 32}em`
  switch (edgeType) {
    case 1: // Raised (hard shadow)
      return [1, 2, 3].map(offset => `${unit(offset)} ${unit(offset)} ${color}`).join(', ')
    case 2: // Depressed (bevel)
      return `${unit(1)} ${unit(1)} rgb(204 204 204), ${unit(-1)} ${unit(-1)} ${color}`
    case 3: // Outline (glow)
      return Array(5).fill(`0 0 ${unit(2)} ${color}`).join(', ')
    case 4: // Drop shadow (soft shadow)
      return [3, 4, 5].map(blur => `${unit(2)} ${unit(2)} ${unit(blur)} ${color}`).join(', ')
    default:
      return ''
  }
}

/**
 * @param {Element} element
 * @param {string} name
 * @returns {number | null}
 */
function getNumber(element, name) {
  const value = element.getAttribute(name)
  if (value === null || value.trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * @param {Element} element
 * @param {string} name
 * @returns {string | null} a 6-digit hex color
 */
function getColor(element, name) {
  const value = element.getAttribute(name)
  return value !== null && /^#[\da-f]{6}$/i.test(value) ? value : null
}

/**
 * @param {string} hex
 * @param {number} opacity
 */
function toRgb(hex, opacity) {
  const [red, green, blue] = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16))
  const alpha = Math.round(Math.min(1, Math.max(0, opacity)) * 1000) / 1000
  return alpha === 1 ? `rgb(${red} ${green} ${blue})` : `rgb(${red} ${green} ${blue} / ${alpha})`
}

/**
 * The player moves coordinates towards the center: 0 is 2% and 100 is 98% of the video.
 * @param {number} coordinate 0-100
 */
function toVideoPercentage(coordinate) {
  return VIDEO_MARGIN + Math.min(100, Math.max(0, coordinate)) * (100 - 2 * VIDEO_MARGIN) / 100
}

/**
 * @typedef {{
 *   bold: boolean,
 *   italic: boolean,
 *   underline: boolean,
 *   color: string,
 *   background: string | null,
 *   textShadow: string,
 *   fontFamily: string,
 *   fontSize: string,
 * }} Pen
 */

/**
 * The style of a pen, or of text without one. Attributes it leaves out keep the style of the
 * captions settings, except that a background color or opacity of its own fills in the other one.
 * @param {Element | undefined} element
 * @returns {Pen}
 */
function readPen(element) {
  if (!element) {
    return { bold: false, italic: false, underline: false, color: '', background: null, textShadow: '', fontFamily: '', fontSize: '' }
  }

  const fontColor = getColor(element, 'fc')
  const fontOpacity = getNumber(element, 'fo')
  const backgroundColor = getColor(element, 'bc')
  const backgroundOpacity = getNumber(element, 'bo')
  const edgeType = getNumber(element, 'et') ?? 0
  const edgeColor = getColor(element, 'ec')
  const size = getNumber(element, 'sz')

  const color = fontColor !== null || fontOpacity !== null
    ? toRgb(fontColor ?? '#ffffff', fontOpacity === null ? 1 : fontOpacity / 255)
    : ''

  return {
    bold: getNumber(element, 'b') === 1,
    italic: getNumber(element, 'i') === 1,
    underline: getNumber(element, 'u') === 1,
    color,
    background: backgroundColor !== null || backgroundOpacity !== null
      ? toRgb(backgroundColor ?? DEFAULT_BACKGROUND_COLOR, backgroundOpacity === null ? DEFAULT_BACKGROUND_OPACITY : backgroundOpacity / 255)
      : null,
    textShadow: getEdgeShadow(edgeType, edgeColor !== null
      ? toRgb(edgeColor, 1)
      : toRgb(DEFAULT_EDGE_COLOR, fontOpacity === null ? 1 : fontOpacity / 255)),
    fontFamily: FONT_FAMILIES[getNumber(element, 'fs') ?? 0] ?? '',
    // Sizes are softened: 200 is 125% and 0, the smallest, is 75%
    fontSize: size === null || size === 100 ? '' : `${Math.round((1 + (Math.max(0, size) / 100 - 1) / 4) * 1000) / 1000}em`,
  }
}

/**
 * @typedef {{
 *   anchorPoint: number,
 *   x: number,
 *   y: number,
 * }} WindowPosition
 */

/**
 * @param {Element | undefined} element
 * @returns {WindowPosition}
 */
function readWindowPosition(element) {
  // Without a position, captions are at the bottom center
  const anchorPoint = element ? getNumber(element, 'ap') ?? 7 : 7
  return {
    anchorPoint: anchorPoint >= 0 && anchorPoint <= 8 ? Math.trunc(anchorPoint) : 7,
    x: toVideoPercentage(element ? getNumber(element, 'ah') ?? 50 : 50),
    y: toVideoPercentage(element ? getNumber(element, 'av') ?? 100 : 100),
  }
}

/**
 * Shaka positions cues inside regions, so a window becomes the largest region that keeps its
 * anchor point at the position: the cue is aligned to the side or the center of the region that
 * the anchor point names. Its lines are aligned the same way, as Shaka can't justify them within
 * a cue that keeps its place, which only differs for windows of several lines.
 * @param {WindowPosition} position
 * @param {Map<string, shaka.text.CueRegion>} regions the regions of the captions, by their extents
 * @returns {shaka.text.CueRegion}
 */
function getRegion({ anchorPoint, x, y }, regions) {
  const column = anchorPoint % 3
  const row = Math.floor(anchorPoint / 3)

  // Lines wrap within the margins, like YouTube's windows, which are at most 96% wide
  const maxRight = 100 - VIDEO_MARGIN
  let left
  let width
  if (column === 0) {
    left = x
    width = maxRight - x
  } else if (column === 1) {
    const half = Math.min(x - VIDEO_MARGIN, maxRight - x)
    left = x - half
    width = half * 2
  } else {
    left = VIDEO_MARGIN
    width = x - VIDEO_MARGIN
  }

  let top
  let height
  if (row === 0) {
    top = y
    height = 100 - y
  } else if (row === 1) {
    const half = Math.min(y, 100 - y)
    top = y - half
    height = half * 2
  } else {
    top = 0
    height = y
  }

  const round = value => Math.round(Math.max(0, value) * 100) / 100
  const key = [left, width, top, height].map(round).join()
  let region = regions.get(key)
  if (!region) {
    region = new shaka.text.CueRegion()
    region.id = 'ft-srv3'
    region.viewportAnchorX = round(left)
    region.viewportAnchorY = round(top)
    region.width = round(width)
    region.height = round(height)
    regions.set(key, region)
  }
  return region
}

/**
 * @param {number} start
 * @param {number} end
 * @param {string} text
 * @param {Pen} pen
 * @returns {shaka.text.Cue}
 */
function createSpanCue(start, end, text, pen) {
  const cue = new shaka.text.Cue(start, end, text)
  if (pen.bold) cue.fontWeight = shaka.text.Cue.fontWeight.BOLD
  if (pen.italic) cue.fontStyle = shaka.text.Cue.fontStyle.ITALIC
  if (pen.underline) cue.textDecoration = [shaka.text.Cue.textDecoration.UNDERLINE]
  cue.color = pen.color
  cue.textShadow = pen.textShadow
  cue.fontFamily = pen.fontFamily
  cue.fontSize = pen.fontSize
  return cue
}

/**
 * Splits text at its line breaks into span cues and line break cues.
 * @param {shaka.text.Cue[]} cues
 * @param {number} start
 * @param {number} end
 * @param {string} text
 * @param {Pen} pen
 */
function pushSpanCues(cues, start, end, text, pen) {
  text.split('\n').forEach((line, index) => {
    if (index > 0) {
      const lineBreak = new shaka.text.Cue(start, end, '')
      lineBreak.lineBreak = true
      cues.push(lineBreak)
    }
    if (line !== '') cues.push(createSpanCue(start, end, line, pen))
  })
}

/**
 * Parses YouTube's srv3 captions.
 * @param {string} text
 * @param {number} [offset] seconds to add to the times
 * @returns {shaka.text.Cue[]}
 */
export function parseYouTubeTimedText(text, offset = 0) {
  const document = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'text/xml')
  const root = document.documentElement
  if (root.nodeName !== 'timedtext' || document.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Invalid YouTube timed text')
  }

  /**
   * @param {string} name
   * @returns {Map<string, Element>}
   */
  const byId = name => new Map(Array.from(root.getElementsByTagName(name), element => [element.getAttribute('id') ?? '', element]))
  const penElements = byId('pen')
  const positionElements = byId('wp')
  const styleElements = byId('ws')

  /** @type {Map<string, Pen>} */
  const pens = new Map()
  /** @param {string | null} id */
  const getPen = (id) => {
    const key = id ?? ''
    let pen = pens.get(key)
    if (!pen) {
      pen = readPen(id === null ? undefined : penElements.get(id))
      pens.set(key, pen)
    }
    return pen
  }

  /** @type {Map<string, shaka.text.CueRegion>} */
  const regions = new Map()
  // Subtitle tools stack a line on itself to give it several edges, which YouTube draws on top of
  // each other. Shaka would list the copies below each other, so only the topmost stays.
  /** @type {Map<string, shaka.text.Cue>} */
  const cues = new Map()
  const body = root.getElementsByTagName('body')[0]
  for (const paragraph of body?.getElementsByTagName('p') ?? []) {
    const startMs = getNumber(paragraph, 't')
    if (startMs === null) continue
    const start = startMs / 1000 + offset
    const end = start + (getNumber(paragraph, 'd') ?? 0) / 1000
    if (end <= start) continue

    const paragraphPen = paragraph.getAttribute('p')
    /** @type {{ text: string, pen: Pen, start: number }[]} */
    const spans = []
    for (const node of paragraph.childNodes) {
      if (node.nodeType === node.TEXT_NODE || node.nodeType === node.CDATA_SECTION_NODE) {
        spans.push({ text: node.nodeValue ?? '', pen: getPen(paragraphPen), start })
      } else if (node.nodeType === node.ELEMENT_NODE && node.nodeName === 's') {
        const element = /** @type {Element} */ (node)
        const spanStart = start + (getNumber(element, 't') ?? 0) / 1000
        spans.push({
          text: element.textContent ?? '',
          pen: getPen(element.getAttribute('p') ?? paragraphPen),
          start: Math.min(end, Math.max(start, spanStart)),
        })
      } else if (node.nodeType === node.ELEMENT_NODE && node.nodeName === 'br') {
        spans.push({ text: '\n', pen: getPen(paragraphPen), start })
      }
    }

    // Zero-width spaces only work around YouTube's upload, and a paragraph of them shows nothing
    const visibleSpans = spans
      .map(span => ({ ...span, text: span.text.replaceAll('\u200B', '').replaceAll('\r\n', '\n') }))
      .filter(span => span.text !== '')
    if (!visibleSpans.some(span => span.text.trim() !== '')) continue
    // Shaka turns the spaces at the end of a span into no-break spaces, which lines can't wrap at,
    // so they go to the start of the next span, like the spaces of YouTube's automatic captions
    for (let index = 0; index < visibleSpans.length - 1; index++) {
      const [trailing] = visibleSpans[index].text.match(/[ \t]+$/) ?? ['']
      if (trailing === '' || visibleSpans[index + 1].text.startsWith('\n')) continue
      visibleSpans[index].text = visibleSpans[index].text.slice(0, -trailing.length)
      visibleSpans[index + 1].text = trailing + visibleSpans[index + 1].text
    }
    const spansWithText = visibleSpans.filter(span => span.text !== '')
    // Line breaks before and after the text only add empty lines
    spansWithText[0].text = spansWithText[0].text.replace(/^\n+/, '')
    spansWithText[spansWithText.length - 1].text = spansWithText[spansWithText.length - 1].text.replace(/\n+$/, '')

    const cue = new shaka.text.Cue(start, end, '')
    const position = readWindowPosition(positionElements.get(paragraph.getAttribute('wp') ?? ''))
    cue.region = getRegion(position, regions)
    cue.textAlign = [shaka.text.Cue.textAlign.LEFT, shaka.text.Cue.textAlign.CENTER, shaka.text.Cue.textAlign.RIGHT][position.anchorPoint % 3]
    cue.displayAlign = [shaka.text.Cue.displayAlign.BEFORE, shaka.text.Cue.displayAlign.CENTER, shaka.text.Cue.displayAlign.AFTER][Math.floor(position.anchorPoint / 3)]

    const style = styleElements.get(paragraph.getAttribute('ws') ?? '')
    const printDirection = style ? getNumber(style, 'pd') : null
    const scrollDirection = style ? getNumber(style, 'sd') : null
    if (printDirection === 1) {
      cue.direction = shaka.text.Cue.direction.HORIZONTAL_RIGHT_TO_LEFT
    } else if (printDirection === 2 || (printDirection === 3 && supportsSidewaysText())) {
      // Columns of upright characters, which go from right to left unless they scroll the other
      // way, or the whole paragraph turned counterclockwise. Shaka puts vertical cues at the side
      // of their region, and the line alignment places them in its column.
      const sideways = printDirection === 3
      cue.writingMode = /** @type {shaka.text.Cue.writingMode} */ (sideways
        ? 'sideways-lr'
        : scrollDirection === 1 ? shaka.text.Cue.writingMode.VERTICAL_LEFT_TO_RIGHT : shaka.text.Cue.writingMode.VERTICAL_RIGHT_TO_LEFT)
      const top = sideways ? shaka.text.Cue.textAlign.RIGHT : shaka.text.Cue.textAlign.LEFT
      const bottom = sideways ? shaka.text.Cue.textAlign.LEFT : shaka.text.Cue.textAlign.RIGHT
      cue.textAlign = [top, shaka.text.Cue.textAlign.CENTER, bottom][Math.floor(position.anchorPoint / 3)]
    }

    // Spans with a background of their own paint it, like YouTube's segments, instead of the
    // captions settings painting one behind the whole cue (`setupCaptionCueLayout`), and the
    // other spans of the paragraph get YouTube's default background
    const ownBackgrounds = spansWithText.some(span => span.pen.background !== null)
    if (ownBackgrounds) cue.backgroundColor = 'transparent'
    for (const span of spansWithText) {
      const spanCues = []
      pushSpanCues(spanCues, span.start, end, span.text, span.pen)
      for (const spanCue of spanCues) {
        if (ownBackgrounds && !spanCue.lineBreak) spanCue.backgroundColor = span.pen.background ?? DEFAULT_BACKGROUND
        cue.nestedCues.push(spanCue)
      }
    }

    // Copies can split the line into other spans, but show each part of it at the same time
    /** @type {{ start: number, text: string }[]} */
    const timedText = []
    for (const span of spansWithText) {
      const previous = timedText.at(-1)
      if (previous?.start === span.start) previous.text += span.text
      else timedText.push({ start: span.start, text: span.text })
    }
    const layer = JSON.stringify([start, end, paragraph.getAttribute('wp'), paragraph.getAttribute('ws'), timedText])
    // A copy can be transparent to only add an edge
    if (cues.has(layer) && spansWithText.every(span => span.pen.color.endsWith('/ 0)'))) continue
    cues.set(layer, cue)
  }

  return [...cues.values()]
}

/** @type {boolean | undefined} */
let sidewaysTextSupport

function supportsSidewaysText() {
  sidewaysTextSupport ??= typeof CSS !== 'undefined' && CSS.supports('writing-mode', 'sideways-lr')
  return sidewaysTextSupport
}

/**
 * Fixes the parts of WebVTT that Shaka misreads:
 * - YouTube's WebVTT puts the colors of uploaded captions into a `Style:` block of the header,
 *   for `c` tags, which Shaka only reads from STYLE blocks after the header, for classes.
 * - Shaka drops the spaces between tags, and spans that only contain spaces, such as the spaces
 *   between the differently colored words of YouTube's uploaded captions.
 * - It also turns the spaces at the end of a tag's text into no-break spaces, see below.
 * - YouTube's WebVTT, which names its kind in the header, places cues horizontally by the
 *   justification of their window instead of its position, so centered captions end up at the
 *   side, and automatic captions at the left edge. Their lines keep only the vertical position.
 * @param {string} text
 * @returns {string}
 */
function normalizeWebVtt(text) {
  let normalized = text.replaceAll(/\r\n?/g, '\n')

  const headerEnd = normalized.search(/\n\n|$/)
  const header = normalized.slice(0, headerEnd)
  const styleMatch = header.match(/^Style:\n([\s\S]*?)(?:^##$|(?![\s\S]))/m)
  if (styleMatch) {
    // Shaka reads a rule's selector up to the last parenthesis of its first line, as in `rgb()`,
    // so each declaration goes on its own line.
    const rules = Array.from(styleMatch[1].matchAll(/::cue\(\s*(?:[a-z]+)?((?:\.[\w-]+)+)\s*\)\s*\{([^}]*)\}/gi), ([, selector, declarations]) =>
      [`::cue(${selector}) {`, ...declarations.split(';').map(declaration => declaration.trim()).filter(Boolean).map(declaration => `${declaration};`), '}'].join('\n'))
    normalized = header.slice(0, styleMatch.index).replace(/\n$/, '') +
      (rules.length > 0 ? `\n\nSTYLE\n${rules.join('\n')}` : '') + normalized.slice(headerEnd)
  }

  if (/^Kind: captions$/m.test(header)) {
    normalized = normalized.replaceAll(/^(\S+[ \t]+-->[ \t]+\S+)(.*)$/gm, (line, timing, settings) =>
      timing + settings.replaceAll(/[ \t]+(?:align|position|size):\S*/g, ''))
  }

  // Only cue text contains tags. Shaka turns the spaces at the end of a tag's text into no-break
  // spaces, which lines can't wrap at, so the spaces go to the start of the next tag instead.
  return normalized.replaceAll(/<([a-z]+)(?:\.[\w.-]*)?(?:\s[^<>]*)?>([ \t]+)<\/\1>/gi, '$2')
    .replaceAll(/>([ \t]+)<([a-z][^<>/]*)>/gi, '><$2>$1')
}

/**
 * The srv3 URL of a YouTube caption track. Translations keep their format, as YouTube refuses most
 * requests for them.
 * @param {string} url
 * @returns {string}
 */
export function toStyledYouTubeCaptionUrl(url) {
  const parsed = URL.parse(url)
  if (!parsed) return url
  const params = parsed.searchParams
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.youtube.com') || parsed.pathname !== '/api/timedtext' ||
    params.get('fmt') !== 'vtt' || params.has('tlang')) {
    return url
  }
  params.set('fmt', 'srv3')
  return parsed.toString()
}

/** @param {string} text */
function isYouTubeTimedTextString(text) {
  return /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*)?<timedtext\b/.test(text.slice(0, 256))
}

/** @param {Uint8Array} data */
function isYouTubeTimedText(data) {
  return isYouTubeTimedTextString(shaka.util.StringUtils.fromUTF8(data.subarray(0, 256)))
}

/** About the height of a line of captions at the default size, in percent of the video height */
const LINE_HEIGHT = 5

/** @param {number} seconds */
function toVttTime(seconds) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000))
  const pad = (value, length = 2) => String(value).padStart(length, '0')
  return `${pad(Math.floor(milliseconds / 3_600_000))}:${pad(Math.floor(milliseconds / 60_000) % 60)}:` +
    `${pad(Math.floor(milliseconds / 1000) % 60)}.${pad(milliseconds % 1000, 3)}`
}

/** @param {string} text */
function escapeVttText(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * The settings that place a cue at the anchor point of its window, see `getRegion`.
 * @param {shaka.text.Cue} cue
 */
function toVttSettings(cue) {
  const { viewportAnchorX: left, viewportAnchorY: top, width, height } = cue.region
  // Captions without settings are at the bottom center too, where the ones shown at the same time,
  // such as the lines of automatic captions, stack instead of covering each other
  if (cue.writingMode === shaka.text.Cue.writingMode.HORIZONTAL_TOP_TO_BOTTOM &&
    cue.textAlign === shaka.text.Cue.textAlign.CENTER && cue.displayAlign === shaka.text.Cue.displayAlign.AFTER &&
    width === 100 - 2 * VIDEO_MARGIN && height === 100 - VIDEO_MARGIN) {
    return ''
  }
  const round = value => Math.round(value * 100) / 100
  const settings = []
  if (cue.writingMode === shaka.text.Cue.writingMode.VERTICAL_RIGHT_TO_LEFT) settings.push('vertical:rl')
  if (cue.writingMode === shaka.text.Cue.writingMode.VERTICAL_LEFT_TO_RIGHT) settings.push('vertical:lr')
  if (cue.writingMode === shaka.text.Cue.writingMode.HORIZONTAL_TOP_TO_BOTTOM) {
    // Chromium's cues have no line alignment, so a line always places the top of a cue, and
    // the ones of centered and bottom windows start about half a line and a line above them
    const lineTop = cue.displayAlign === shaka.text.Cue.displayAlign.BEFORE
      ? top
      : cue.displayAlign === shaka.text.Cue.displayAlign.CENTER ? top + height / 2 - LINE_HEIGHT / 2 : top + height - LINE_HEIGHT
    settings.push(`line:${round(Math.min(100 - LINE_HEIGHT, Math.max(0, lineTop)))}%`)
    if (cue.textAlign === shaka.text.Cue.textAlign.LEFT) {
      settings.push(`position:${round(left)}%,line-left`, 'align:left')
    } else if (cue.textAlign === shaka.text.Cue.textAlign.RIGHT) {
      settings.push(`position:${round(left + width)}%,line-right`, 'align:right')
    } else {
      settings.push(`position:${round(left + width / 2)}%`, 'align:center')
    }
  }
  return settings.length > 0 ? ` ${settings.join(' ')}` : ''
}

/**
 * Converts captions for track elements, which only read WebVTT: YouTube's srv3 captions keep their
 * text styles, colors and positions, as far as Shaka reads them from the cues of track elements.
 * @param {string} text srv3 or WebVTT
 * @returns {string}
 */
export function toNativeWebVtt(text) {
  if (!isYouTubeTimedTextString(text)) return normalizeWebVtt(text)

  const blocks = parseYouTubeTimedText(text).map((cue) => {
    const payload = cue.nestedCues.map((span) => {
      if (span.lineBreak) return '\n'
      let markup = escapeVttText(span.payload)
      // Shaka reads the color of font tags, which a style block can't give track elements
      if (span.color) markup = `<font color="${span.color}">${markup}</font>`
      if (span.textDecoration.length > 0) markup = `<u>${markup}</u>`
      if (span.fontStyle === shaka.text.Cue.fontStyle.ITALIC) markup = `<i>${markup}</i>`
      if (span.fontWeight === shaka.text.Cue.fontWeight.BOLD) markup = `<b>${markup}</b>`
      return span.startTime > cue.startTime ? `<${toVttTime(span.startTime)}>${markup}` : markup
    }).join('')
    return `${toVttTime(cue.startTime)} --> ${toVttTime(cue.endTime)}${toVttSettings(cue)}\n${payload}`
  })
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`
}

/**
 * Shaka's WebVTT parser, which also reads YouTube's srv3 captions and WebVTT that it misreads,
 * see `normalizeWebVtt`. YouTube's caption URLs name the format, and requests for srv3 only
 * change that, so its captions keep the WebVTT MIME type of the other formats.
 * @implements {shaka.extern.TextParser}
 */
export class CaptionTextParser {
  constructor() {
    /** @private */
    this._vttParser = new shaka.text.VttTextParser()
  }

  /** @param {Uint8Array} data */
  parseInit(data) {
    this._vttParser.parseInit(data)
  }

  /** @param {boolean} sequenceMode */
  setSequenceMode(sequenceMode) {
    this._vttParser.setSequenceMode(sequenceMode)
  }

  /** @param {string} manifestType */
  setManifestType(manifestType) {
    this._vttParser.setManifestType(manifestType)
  }

  /**
   * @param {Uint8Array} data
   * @param {shaka.extern.TextParser.TimeContext} time
   * @param {?string} uri
   * @param {Array<string>} images
   * @returns {shaka.text.Cue[]}
   */
  parseMedia(data, time, uri, images) {
    if (isYouTubeTimedText(data)) {
      return parseYouTubeTimedText(shaka.util.StringUtils.fromUTF8(data), time.periodStart)
    }
    const text = shaka.util.StringUtils.fromUTF8(data)
    const normalized = normalizeWebVtt(text)
    return this._vttParser.parseMedia(
      normalized === text ? data : new TextEncoder().encode(normalized), time, uri, images)
  }
}

shaka.text.TextEngine.registerParser('text/vtt', () => new CaptionTextParser())
