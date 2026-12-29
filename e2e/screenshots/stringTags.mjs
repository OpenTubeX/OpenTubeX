// Finds out which strings of static/locales/en-US.yaml a page shows, and where.
import { writeFile } from 'node:fs/promises'

import { expect } from '../helpers/app.mjs'
import { waitForUiSettled } from '../helpers/screenshots.mjs'

/**
 * Wraps every English message in invisible characters that hold its number, and
 * keeps the original messages. No font draws these characters and they have no width.
 */
function markMessages() {
  const app = document.querySelector('#app').__vue_app__
  const i18n = app._context.provides[app.__VUE_I18N_SYMBOL__].global
  const original = i18n.getLocaleMessage('en-US')
  const keys = []
  const mark = text => {
    const digits = keys.length.toString(4).replace(/\d/g, digit => String.fromCharCode(0x2061 + Number(digit)))
    // Each plural form is shown on its own.
    return text.split(' | ').map(form => `\u2060${digits}${form}\u2060`).join(' | ')
  }
  const walk = (value, path) => {
    if (typeof value === 'string') {
      const marked = mark(value)
      keys.push({ key: path.join('.'), text: value })
      return marked
    }
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, walk(child, [...path, key])]))
  }
  window.__strings = { i18n, original, keys }
  i18n.setLocaleMessage('en-US', walk(original, []))
}

function unmarkMessages() {
  const { i18n, original } = window.__strings
  i18n.setLocaleMessage('en-US', original)
}

/** Reads the marks of everything visible in the window. */
function readTags() {
  const { keys } = window.__strings
  const number = digits => parseInt([...digits].map(digit => digit.charCodeAt(0) - 0x2061).join(''), 4)
  const MARKS = /\u2060([\u2061-\u2064]+)?/g
  /** @type {Map<string, { key: string, x: number, y: number, width: number, height: number }>} */
  const tags = new Map()

  /** Clips a rectangle to what its ancestors and the window show of it. */
  const visiblePart = (element, rect) => {
    let [left, top, right, bottom] = [rect.left, rect.top, rect.right, rect.bottom]
    const clip = box => {
      left = Math.max(left, box.left)
      top = Math.max(top, box.top)
      right = Math.min(right, box.right)
      bottom = Math.min(bottom, box.bottom)
    }
    clip({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })
    for (let parent = element; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent)
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') clip(parent.getBoundingClientRect())
      if (style.position === 'fixed') break
    }
    return { x: left, y: top, width: right - left, height: bottom - top }
  }

  const OVERLAYS = '[role="dialog"], [role="menu"], [role="listbox"], dialog, [popover]'
  /** Whether what is on top at the element's place belongs to something else, such as a dialog or a sticky header. */
  const isCovered = (element, top) => {
    if (!top) return true
    if (top.closest(OVERLAYS)?.contains(element) === false) return true
    // Elements that ignore the pointer are never on top.
    if (getComputedStyle(element).pointerEvents === 'none') return false
    // A control and its label can overlap.
    let ancestor = element
    for (let level = 0; level < 6 && ancestor; level++) {
      if (ancestor.contains(top)) return false
      ancestor = ancestor.parentElement
    }
    return !top.contains(element)
  }

  const add = (key, element, rect) => {
    // A dialog says more about a string than the page behind it.
    const inDialog = element.closest(OVERLAYS) !== null
    if ((tags.has(key) && (!inDialog || tags.get(key).inDialog)) || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return
    const area = visiblePart(element, rect)
    // At least half of it must be in the picture.
    if (area.width < 4 || area.height < 4 || area.width * area.height < rect.width * rect.height / 2) return
    if (isCovered(element, document.elementFromPoint(area.x + area.width / 2, area.y + area.height / 2))) return
    tags.set(key, {
      key,
      inDialog,
      x: Math.max(0, Math.floor(area.x)),
      y: Math.max(0, Math.floor(area.y)),
      width: Math.ceil(area.width),
      height: Math.ceil(area.height),
    })
  }

  // A message can span several nodes, when a component fills its placeholders.
  const open = []
  const byText = new Map()
  for (const { key, text } of keys) byText.set(text, byText.has(text) ? null : key)
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const node = texts.currentNode
    if (['SCRIPT', 'STYLE', 'TITLE'].includes(node.parentElement?.tagName)) continue
    for (const match of node.data.matchAll(MARKS)) {
      if (match[1]) {
        open.push({ key: keys[number(match[1])]?.key, node, offset: match.index + match[0].length })
        continue
      }
      const start = open.pop()
      if (!start?.key) continue
      const range = document.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(node, match.index)
      const element = range.commonAncestorContainer.nodeType === Node.TEXT_NODE ? node.parentElement : range.commonAncestorContainer
      add(start.key, element, range.getBoundingClientRect())
    }
    // Text written before the messages were marked, such as an open menu's.
    const text = node.data.trim()
    if (text && !text.includes('\u2060') && byText.get(text)) {
      const range = document.createRange()
      range.selectNodeContents(node)
      add(byText.get(text), node.parentElement, range.getBoundingClientRect())
    }
  }

  // Placeholders, and the names and tooltips of icon buttons.
  for (const element of document.querySelectorAll('[placeholder], [aria-label], [title], [data-tooltip]')) {
    for (const name of ['placeholder', 'aria-label', 'title', 'data-tooltip']) {
      const value = element.getAttribute(name)
      // A filled field hides its placeholder, which is often its name too.
      if (!value || (element.value && value === element.getAttribute('placeholder'))) continue
      const key = keys[number(/\u2060([\u2061-\u2064]+)/.exec(value)?.[1] ?? '')]?.key ?? byText.get(value.trim())
      const rect = element.getBoundingClientRect()
      // The name of a large region says nothing about a place in the picture.
      if (key && (name === 'placeholder' || rect.width * rect.height < 40_000)) add(key, element, rect)
    }
  }
  return [...tags.values()].map(({ inDialog, ...tag }) => tag)
}

/**
 * Takes a picture of the window, and writes the strings in it to a JSON file next to it.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} name
 * @param {Set<string> | null} [seen] takes no picture when it would only show strings with these keys
 * @param {number} [minimum] how many other strings it must show instead of one
 * @returns {Promise<string[]>} the keys of the strings in the picture
 */
export async function takeTaggedScreenshot(page, testInfo, name, seen = null, minimum = 1) {
  // Images requested before the test answered them load on the app's second try.
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('img.retryImagePlaceholder, .retryImageShimmer, .retryImageSkeleton')].filter(element => {
    const rect = element.getBoundingClientRect()
    return element.checkVisibility() && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth
  }).length), { message: `the images of ${name} must load` }).toBe(0)
  await waitForUiSettled(page)
  await page.evaluate(markMessages)
  try {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await waitForUiSettled(page)
    const tags = await page.evaluate(readTags)
    expect(tags.length, `${name} must show strings of the app`).toBeGreaterThan(0)
    if (seen && tags.filter(tag => !seen.has(tag.key)).length < minimum) return []
    await page.screenshot({
      path: testInfo.outputPath(`${name}.png`),
      style: '.os-scrollbar, [data-sonner-toaster] { visibility: hidden !important; }',
    })
    await writeFile(testInfo.outputPath(`${name}.json`), JSON.stringify(tags))
    return tags.map(tag => tag.key)
  } finally {
    await page.evaluate(unmarkMessages)
  }
}
