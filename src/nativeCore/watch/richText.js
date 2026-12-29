// @ts-check
// Turns the HTML of descriptions, comments, titles and chat messages into
// spans, which Compose draws without an HTML parser. Only text, links, a few
// text styles and images pass, whatever the HTML holds.
import { toRaw } from 'vue'
import { toLink } from '../format/links.js'

/**
 * @typedef {object} TextSpan
 * @property {string} text for an image, what it stands for
 * @property {true} [bold]
 * @property {true} [italic]
 * @property {true} [strike]
 * @property {true} [marked] found by the search
 * @property {string} [link]
 * @property {number} [timeSeconds] seeks the video, instead of a link
 * @property {string} [icon] the site shown before the link's label, such as `youtube`
 * @property {{ url: string, alt: string, size: number }} [image]
 */

/** @type {Record<string, 'bold' | 'italic' | 'strike'>} */
const STYLES = { B: 'bold', STRONG: 'bold', I: 'italic', EM: 'italic', S: 'strike', STRIKE: 'strike', DEL: 'strike' }
const BLOCKS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'])
/** Never shown, as they hold code or other documents. */
const HIDDEN = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'NOSCRIPT', 'TITLE', 'HEAD'])
const DEFAULT_IMAGE_SIZE = 16
// As in FtTimestampCatcher.vue. Starting only at the beginning of a number
// keeps long digit runs in remote text from taking quadratic time.
const TIMESTAMP = /(?<!\d)(?:(\d+):)?(\d+):(\d+)/g

/**
 * @param {Omit<TextSpan, 'text'>} first
 * @param {Omit<TextSpan, 'text'>} second
 */
function hasSameStyle(first, second) {
  return !first.image && !second.image && first.bold === second.bold && first.italic === second.italic &&
    first.strike === second.strike && first.marked === second.marked && first.link === second.link &&
    first.timeSeconds === second.timeSeconds && first.icon === second.icon
}

/**
 * A plain text with the matches of a search marked.
 * @param {string} text
 * @param {string} query in lower case, or empty to mark nothing
 * @returns {TextSpan[]}
 */
export function markMatches(text, query) {
  const lowered = query === '' ? '' : text.toLocaleLowerCase()
  // Some characters have a longer lower case, after which positions no longer match
  if (query === '' || lowered.length !== text.length) return text === '' ? [] : [{ text }]
  /** @type {TextSpan[]} */
  const spans = []
  let end = 0
  for (let start = lowered.indexOf(query); start !== -1; start = lowered.indexOf(query, end)) {
    if (start > end) spans.push({ text: text.slice(end, start) })
    end = start + query.length
    spans.push({ text: text.slice(start, end), marked: true })
  }
  if (end < text.length) spans.push({ text: text.slice(end) })
  return spans
}

/**
 * @param {string | null | undefined} html
 * @param {{ timestamps?: boolean, highlight?: string }} [options] `highlight` marks the matches of a search
 * @returns {TextSpan[]}
 */
export function htmlToSpans(html, { timestamps = false, highlight = '' } = {}) {
  /** @type {TextSpan[]} */
  const spans = []
  const query = highlight.trim().toLocaleLowerCase()

  /** @param {TextSpan} span */
  function push(span) {
    const last = spans.at(-1)
    if (last && hasSameStyle(last, span)) last.text += span.text
    else spans.push(span)
  }

  /**
   * @param {string} text
   * @param {Omit<TextSpan, 'text'>} style
   */
  function pushMarked(text, style) {
    for (const span of markMatches(text, query)) push({ ...style, ...span })
  }

  /**
   * @param {string} text
   * @param {Omit<TextSpan, 'text'>} style
   */
  function pushText(text, style) {
    // The label of a link with an icon is its page's title, not a position in this video
    if (!timestamps || style.icon) {
      pushMarked(text, style)
      return
    }
    let end = 0
    for (const match of text.matchAll(TIMESTAMP)) {
      pushMarked(text.slice(end, match.index), style)
      const [timestamp, hours, minutes, seconds] = match
      const { link: _link, ...rest } = style
      pushMarked(timestamp, { ...rest, timeSeconds: Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds) })
      end = match.index + timestamp.length
    }
    pushMarked(text.slice(end), style)
  }

  function breakLine() {
    const last = spans.at(-1)
    if (last && !last.text.endsWith('\n')) push({ text: '\n' })
  }

  /**
   * @param {ChildNode} node
   * @param {Omit<TextSpan, 'text'>} style
   */
  function read(node, style) {
    if (node.nodeType === node.TEXT_NODE) {
      pushText(node.nodeValue ?? '', style)
      return
    }
    if (node.nodeType !== node.ELEMENT_NODE) return
    const element = /** @type {Element} */ (node)
    const { tagName } = element
    if (HIDDEN.has(tagName)) return
    if (tagName === 'BR') {
      push({ text: '\n' })
      return
    }
    if (tagName === 'IMG') {
      const alt = element.getAttribute('alt') ?? ''
      const url = URL.parse(element.getAttribute('src') ?? '', 'https://www.youtube.com/')
      if (url?.protocol === 'https:') {
        push({ ...style, text: alt, image: { url: url.href, alt, size: Number(element.getAttribute('width')) || DEFAULT_IMAGE_SIZE } })
      } else if (alt !== '') {
        pushText(alt, style)
      }
      return
    }

    const isBlock = BLOCKS.has(tagName)
    if (isBlock) breakLine()
    const textStyle = STYLES[tagName]
    const link = tagName === 'A' ? toLink(element.getAttribute('href')) : undefined
    const icon = tagName === 'A' ? element.getAttribute('data-link-icon') ?? undefined : undefined
    const inner = { ...style, ...(textStyle && { [textStyle]: true }), ...(link && { link }), ...(link && icon && { icon }) }
    for (const child of element.childNodes) read(child, inner)
    if (isBlock) breakLine()
  }

  const source = html ?? ''
  if (!/[<&]/.test(source)) {
    pushText(source, {})
    return spans
  }
  // An inert document neither loads images nor runs scripts.
  for (const node of new DOMParser().parseFromString(source, 'text/html').body.childNodes) read(node, {})
  // A closing paragraph ends the text rather than adding an empty line.
  const last = spans.at(-1)
  if (last && /<\/(?:p|div|li)>\s*$/i.test(source)) {
    last.text = last.text.replace(/\n$/, '')
    if (last.text === '' && !last.image) spans.pop()
  }
  return spans
}

/** @type {WeakMap<object, { html: string | null | undefined, highlight: string, spans: TextSpan[] }>} */
const lastSpans = new WeakMap()

/**
 * As `htmlToSpans`, but parses the text of a comment or message again only once
 * it changed. A slice reads all of its list again when anything in one changes.
 * @param {object} owner has one such text, always with the same `timestamps`
 * @param {string | null | undefined} html
 * @param {{ timestamps?: boolean, highlight?: string }} [options]
 */
export function cachedSpans(owner, html, options) {
  const key = toRaw(owner)
  const highlight = options?.highlight ?? ''
  const last = lastSpans.get(key)
  if (last && last.html === html && last.highlight === highlight) return last.spans
  const spans = htmlToSpans(html, options)
  lastSpans.set(key, { html, highlight, spans })
  return spans
}
