// @ts-check
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/**
 * Where a link in remote HTML leads. Other schemes could start any app.
 * @param {string | null} href
 * @returns {string | undefined}
 */
export function toLink(href) {
  if (!href) return undefined
  // Invidious links YouTube's pages relative to its own.
  const url = URL.parse(href.replace(/^#\//, '/'), 'https://www.youtube.com/')
  return url && LINK_PROTOCOLS.has(url.protocol) ? url.href : undefined
}
