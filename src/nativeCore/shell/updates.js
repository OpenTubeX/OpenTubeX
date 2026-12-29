// @ts-check
// Update checks, their release notes and the installation, which
// useAppUpdates.js runs. The app draws the notes from the blocks below.
import { effectScope, shallowRef } from 'vue'
import { useAppUpdates } from '../../renderer/composables/useAppUpdates'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { openExternalLink } from './links.js'

/** @type {any} */
const t = i18n.global.t

/** The app asks for the prompt before the checks start. */
const updates = shallowRef(/** @type {ReturnType<typeof useAppUpdates> | null} */ (null))

export function startUpdates() {
  updates.value = /** @type {any} */ (effectScope(true).run(() => /** @type {any} */ (useAppUpdates)({
    store, t, handleExternalLink: (/** @type {string} */ url) => { openExternalLink(url) },
  })))
  setTimeout(() => updates.value?.checkForNewUpdates(), 500)
  updates.value?.startUpdateChecks()
}

const INLINE = new Set(['A', 'B', 'STRONG', 'I', 'EM', 'CODE', 'S', 'DEL'])

/** @param {string} text */
const escapeHtml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/**
 * The text of an element with only the inline tags the app draws.
 * @param {Node} node
 * @returns {string}
 */
function inlineHtml(node) {
  if (node.nodeType === Node.TEXT_NODE) return escapeHtml((node.textContent ?? '').replaceAll(/\s+/g, ' '))
  if (!(node instanceof Element)) return ''
  const content = [...node.childNodes].map(inlineHtml).join('')
  if (node.tagName === 'BR') return '<br>'
  if (!INLINE.has(node.tagName)) return content
  const tag = node.tagName.toLowerCase()
  const href = node.getAttribute('href')
  return tag === 'a'
    ? /^https:\/\//.test(href ?? '') ? `<a href="${escapeHtml(href ?? '').replaceAll('"', '&quot;')}">${content}</a>` : content
    : `<${tag}>${content}</${tag}>`
}

/**
 * Release notes as a flat list the app draws top to bottom.
 * @param {string} html
 */
function toBlocks(html) {
  /** @type {{ type: string, html?: string, level?: number, url?: string, label?: string, alert?: string }[]} */
  const blocks = []
  const page = new DOMParser().parseFromString(html, 'text/html')
  /** @param {ParentNode} parent @param {number} depth @param {string} [alert] */
  function read(parent, depth, alert) {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.textContent?.trim()) blocks.push({ type: 'text', html: inlineHtml(node), level: depth, alert })
        continue
      }
      if (!(node instanceof Element)) continue
      const { tagName } = node
      if (/^H[1-6]$/.test(tagName)) blocks.push({ type: 'heading', html: inlineHtml(node), level: Number(tagName[1]), alert })
      else if (tagName === 'UL' || tagName === 'OL') {
        [...node.children].forEach((item, index) => {
          const nested = [...item.children].filter(child => ['UL', 'OL'].includes(child.tagName))
          nested.forEach(child => child.remove())
          images(item)
          const text = inlineHtml(item).trim()
          if (text) blocks.push({ type: 'item', html: text, level: depth, label: tagName === 'OL' ? `${/** @type {HTMLOListElement} */ (node).start + index}.` : '•', alert })
          nested.forEach(child => read(wrap(child), depth + 1, alert))
        })
      } else if (tagName === 'PRE') blocks.push({ type: 'code', html: escapeHtml((node.textContent ?? '').trimEnd()).replaceAll('\n', '<br>'), alert })
      else if (tagName === 'HR') blocks.push({ type: 'divider' })
      else if (tagName === 'BLOCKQUOTE') read(node, depth, node.getAttribute('data-alert') ?? 'quote')
      else if (tagName === 'P' || INLINE.has(tagName)) {
        images(node)
        const text = inlineHtml(node).trim()
        if (text) blocks.push({ type: 'text', html: text, level: depth, alert })
      } else if (tagName === 'IMG') image(node)
      else if (tagName !== 'SCRIPT' && tagName !== 'STYLE') read(node, depth, alert)
    }
  }
  /** @param {Element} element */
  function wrap(element) {
    const holder = page.createElement('div')
    holder.append(element)
    return holder
  }
  /** @param {Element} element */
  function image(element) {
    const url = element.getAttribute('src') ?? ''
    if (/^https:\/\//.test(url)) blocks.push({ type: 'image', url, label: element.getAttribute('alt') ?? '' })
  }
  /** @param {Element} element shows its images above its text */
  function images(element) {
    for (const child of element.querySelectorAll('img')) {
      image(child)
      child.remove()
    }
  }
  read(page.body, 0)
  return blocks
}

export const updateSlices = {
  /** The update prompt, or null while it is closed. */
  'shell.update': () => {
    if (!updates.value?.showReleaseNotes.value) return null
    const { androidUpdate, androidUpdateProgress, changeLogTitle, updateChangelog } = updates.value
    return {
      title: changeLogTitle.value,
      blocks: toBlocks(updateChangelog.value),
      updater: androidUpdate.value?.updater?.label ?? null,
      canInstall: androidUpdate.value?.apk != null,
      progress: androidUpdateProgress.value,
    }
  },
}

export const updateApi = {
  'shell.installUpdate': () => updates.value?.installUpdate(),
  'shell.cancelUpdate': () => updates.value?.cancelUpdate(),
  'shell.openUpdater': () => updates.value?.openUpdater(),
  'shell.closeUpdate': () => updates.value?.closeReleaseNotes(),
  'shell.openDownloadsPage': () => updates.value?.openDownloadsPage(),
  'shell.openDonatePage': () => updates.value?.openDonatePage(),
}
