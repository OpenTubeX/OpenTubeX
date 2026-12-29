// @ts-check
import { getPostText } from '../../renderer/components/FtCommunityPost/postText'
import { escapeHTML } from '../../renderer/helpers/feed-metadata.js'
import { linkifyDescription } from '../../renderer/helpers/descriptionLinks'
import { toLink } from './links.js'

/**
 * Text with links and emphasis, by offsets into the plain text.
 * @typedef {{ text: string, spans: { start: number, end: number, link?: string, bold?: true, italic?: true, strike?: true }[] }} RichText
 */

/** @type {Record<string, 'bold' | 'italic' | 'strike'>} */
const STYLES = { B: 'bold', STRONG: 'bold', I: 'italic', EM: 'italic', S: 'strike', STRIKE: 'strike', DEL: 'strike' }
const BLOCKS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'])

/**
 * Reads the shared code's HTML, such as linked descriptions. Nothing in it runs or loads.
 * @param {string} html
 * @returns {RichText}
 */
export function richText(html) {
  if (!/[<&]/.test(html)) return { text: withoutLastBreak(html), spans: [] }
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  /** @type {RichText} */
  const result = { text: '', spans: [] }
  /** @param {Node} node */
  const append = node => {
    if (node.nodeType === Node.TEXT_NODE) {
      result.text += node.nodeValue ?? ''
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (node.tagName === 'BR') {
      result.text += '\n'
      return
    }
    if (node.tagName === 'IMG') {
      result.text += node.getAttribute('alt') ?? ''
      return
    }
    if (BLOCKS.has(node.tagName) && result.text !== '' && !result.text.endsWith('\n')) result.text += '\n'
    const start = result.text.length
    node.childNodes.forEach(append)
    if (result.text.length === start) return
    const link = node.tagName === 'A' ? toLink(node.getAttribute('href')) : undefined
    const style = STYLES[node.tagName]
    if (link || style) result.spans.push({ start, end: result.text.length, ...(link ? { link } : {}), ...(style ? { [style]: true } : {}) })
  }
  body.childNodes.forEach(append)
  result.text = withoutLastBreak(result.text)
  for (const span of result.spans) span.end = Math.min(span.end, result.text.length)
  return result
}

/** Browsers leave out a line break at the end of a block. @param {string} text */
function withoutLastBreak(text) {
  return text.replace(/\n$/, '')
}

/** Plain text of other people, such as a description or translation, with its links. @param {string} text */
export function linkedText(text) {
  return richText(linkifyDescription(escapeHTML(text)))
}

/** Posts format again with each step of the clock. @type {WeakMap<ReturnType<typeof getPostText>, RichText>} */
const parsedPosts = new WeakMap()

/** @param {string | undefined} text the HTML of a post */
export function postText(text) {
  const post = getPostText(text ?? '')
  let parsed = parsedPosts.get(post)
  if (!parsed) {
    parsed = richText(post.linked)
    parsedPosts.set(post, parsed)
  }
  return parsed
}

/** The plain text of a post, which translations use. @param {string | undefined} text */
export function postSource(text) {
  return getPostText(text ?? '').source
}
