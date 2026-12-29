import { usesInvidiousInstance } from '../../apiBackends'
import { SEARCH_CHAR_LIMIT } from '../../constants'
import { buildSearchUrl, parseSearchEngines } from '../../searchEngines'
import { removeTrackingParameters } from '../../trackingParameters'
import store from '../store/index'
import { collapseSeparators } from './menuSeparators'
import { truncateSelectionForLabel } from './selectionLabel'
import { isShareableOpenTubeXRoute, transformOpenTubeXRouteUrl } from './share'
import { THUMBNAIL_IMAGE_EXTENSIONS } from './thumbnailFileName'
import { copyToClipboard, ERROR_TOAST_ICON, showToast } from './utils'
import { clipboard } from '../platform/clipboard'
import { files } from '../platform/files'
import i18n from '../i18n/index'
import { getAppLinkUrl } from './youtube-link-context-menu'

// Email and number inputs hide their selection from scripts, so they keep the browser's menu
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'password'])
const TIMESTAMP_PATTERN = /(\d{1,2}:)*\d{1,2}:\d{2}/
// The app shows SVG images too, such as placeholders
const IMAGE_EXTENSIONS = { ...THUMBNAIL_IMAGE_EXTENSIONS, 'image/svg+xml': 'svg' }

/**
 * @param {Element} target
 * @returns {HTMLInputElement | HTMLTextAreaElement | HTMLElement | null}
 */
function getEditable(target) {
  const editable = target.closest('input, textarea, [contenteditable]')
  if (editable instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(editable.type) ? editable : null
  if (editable instanceof HTMLTextAreaElement) return editable
  return editable instanceof HTMLElement && editable.isContentEditable ? editable : null
}

/**
 * @param {Element} target
 * @param {HTMLElement | null} editable
 */
function getSelectionText(target, editable) {
  if ((editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) && editable.selectionStart !== null) {
    return editable.value.slice(editable.selectionStart, editable.selectionEnd ?? editable.selectionStart)
  }

  // A right-click on nonselectable content keeps a selection elsewhere on the
  // page, which isn't the target
  const selection = window.getSelection()
  return selection?.containsNode(target, true) ? selection.toString() : ''
}

/**
 * Whatever identifies the editable's selection, to tell whether it changed
 * @param {HTMLElement} editable
 */
function getSelectionState(editable) {
  if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
    return [editable.value, editable.selectionStart, editable.selectionEnd]
  }

  const selection = window.getSelection()
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  return [editable.textContent, range?.startContainer, range?.startOffset, range?.endContainer, range?.endOffset]
}

/**
 * @param {string} key
 * @param {string} fallback
 * @param {() => unknown} run
 * @param {{ labelParameters?: Record<string, string | number>, enabled?: boolean }} [options]
 */
function menuItem(key, fallback, run, { labelParameters, enabled = true } = {}) {
  return { type: 'normal', label: fallback, labelKey: key, labelParameters, enabled, run }
}

/** @param {string} url */
function openInNewTab(url) {
  window.open(url, '_blank', 'noopener')
}

/** @param {string} url */
async function fetchImage(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.blob()
}

/**
 * Browsers only put PNG images on the clipboard.
 * @param {Blob} image
 * @returns {Promise<Blob>}
 */
async function toPng(image) {
  if (image.type === 'image/png') return image
  const bitmap = await createImageBitmap(image)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d').drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode the image')), 'image/png')
  })
}

/** @param {string} url */
async function copyImage(url) {
  try {
    // Safari only writes during the click, so the item takes the image as a promise
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': fetchImage(url).then(toPng) })])
  } catch (error) {
    console.error('Failed to copy the image:', error)
    showToast({ message: `${i18n.global.t('Clipboard.Copy failed')}: ${error}`, time: 5000, icon: ERROR_TOAST_ICON })
  }
}

/** @param {string} url */
async function saveImage(url) {
  let image
  try {
    image = await fetchImage(url)
  } catch (error) {
    // Images from servers that don't allow reading them can still be saved from their own tab
    console.error('Failed to download the image:', error)
    openInNewTab(url)
    return
  }

  // Data and blob URLs, such as cached avatars, have no file name
  const urlName = (url.startsWith('http') && new URL(url).pathname.split('/').pop()) || 'image'
  const mimeType = image.type.split(';')[0].trim().toLowerCase()
  const extension = IMAGE_EXTENSIONS[mimeType] ?? urlName.match(/\.(\w+)$/)?.[1]?.toLowerCase() ?? 'jpg'
  try {
    await files.saveFile({
      fileName: `${urlName.replace(/\.\w+$/, '')}.${extension}`,
      content: image,
      description: extension.toUpperCase(),
      mimeType: mimeType || 'image/jpeg',
      extension: `.${extension}`,
      rememberDirectoryId: 'saved-images',
      startIn: 'pictures'
    })
  } catch (error) {
    console.error('Failed to save the image:', error)
  }
}

/**
 * @param {string} selection
 */
function createExternalSearchItem(selection) {
  const engines = parseSearchEngines(store.getters.getContextMenuSearchEngines).filter(engine => engine.enabled)
  const search = engine => () => openInNewTab(buildSearchUrl(engine.url, selection))
  if (engines.length === 1) {
    return {
      ...menuItem('Context Menu.Search With', `Search with ${engines[0].name}`, search(engines[0]), { labelParameters: { engine: engines[0].name } }),
      faviconSource: engines[0].url
    }
  }

  return engines.length > 1 && {
    type: 'normal',
    label: 'Search with...',
    labelKey: 'Context Menu.Search With Multiple',
    enabled: true,
    submenu: engines.map(engine => ({ type: 'normal', label: engine.name, enabled: true, faviconSource: engine.url, run: search(engine) }))
  }
}

/**
 * Builds the web version's context menu, which replaces the browser's menu.
 * Electron builds the same entries in the main process.
 * @param {Element} target
 * @param {{ ignoreLinks?: boolean }} [options] `ignoreLinks` leaves link
 *   commands to menus that provide their own
 */
export function getWebContextMenuItems(target, { ignoreLinks = false } = {}) {
  // Without a secure connection, only the browser's menu can use the clipboard
  if (!window.isSecureContext) return []

  const appUrl = window.location.href.split('#')[0]
  const editable = getEditable(target)
  const isEditable = editable !== null && !editable.matches(':disabled, [readonly]')
  const link = ignoreLinks ? null : target.closest('a[href]')
  // YouTube links that the app opens itself get the commands of links within the app
  const linkUrl = link instanceof HTMLAnchorElement ? getAppLinkUrl(link.href) : ''
  const linkText = link?.textContent?.trim() ?? ''
  const [linkBase, linkRoute] = linkUrl.split('#')
  const isInAppUrl = linkUrl !== '' && linkBase === appUrl && linkRoute?.startsWith('/') === true
  // Like browsers, never copy or search a password
  const selectionText = editable instanceof HTMLInputElement && editable.type === 'password' ? '' : getSelectionText(target, editable)
  const trimmedSelection = selectionText.trim()
  const hasSelection = selectionText.length > 0
  const searchable = trimmedSelection.length <= SEARCH_CHAR_LIMIT
  const selectionLabel = truncateSelectionForLabel(trimmedSelection)
  const selectionState = isEditable ? getSelectionState(editable) : []
  const image = target.closest('img')
  const imageUrl = image instanceof HTMLImageElement ? image.currentSrc || image.src : ''

  const items = [
    isInAppUrl && menuItem('Context Menu.Open in a New Tab', 'Open in a New Tab', () => openInNewTab(linkUrl)),
    isEditable && menuItem('Context Menu.Select All', 'Select All', () => {
      if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
        editable.select()
      } else {
        window.getSelection()?.selectAllChildren(editable)
      }
    }),
    isEditable && menuItem('Cut', 'Cut', async () => {
      if (!await copyToClipboard(selectionText)) return
      // Skip the deletion if the text or selection changed while copying
      if (getSelectionState(editable).every((value, index) => value === selectionState[index])) {
        editable.focus()
        // Unlike changing the value, this keeps the undo history and fires input events
        document.execCommand('delete')
      }
    }, { enabled: hasSelection }),
    (isEditable || hasSelection) && menuItem('Copy', 'Copy', () => copyToClipboard(selectionText), { enabled: hasSelection }),
    isEditable && menuItem('Paste', 'Paste', async () => {
      try {
        const text = await clipboard.readText()
        editable.focus()
        document.execCommand('insertText', false, text)
      } catch (error) {
        console.error('Failed to paste from the clipboard:', error)
      }
    }, { enabled: window.isSecureContext && typeof navigator.clipboard?.readText === 'function' }),
    { type: 'separator' },
    imageUrl !== '' && menuItem('Context Menu.Save Image As…', 'Save Image As…', () => saveImage(imageUrl)),
    imageUrl !== '' && typeof ClipboardItem === 'function' && menuItem('Context Menu.Copy Image', 'Copy Image', () => copyImage(imageUrl)),
    imageUrl !== '' && menuItem('Context Menu.Copy Image Address', 'Copy Image Address', () => copyToClipboard(imageUrl)),
    { type: 'separator' },
    linkUrl !== '' && !isInAppUrl && menuItem('Context Menu.Copy Link', 'Copy Link', () => copyToClipboard(removeTrackingParameters(linkUrl))),
    isInAppUrl && isShareableOpenTubeXRoute(linkRoute) &&
      menuItem('Context Menu.Copy YouTube Link', 'Copy YouTube Link', () => copyToClipboard(transformOpenTubeXRouteUrl(linkRoute, true))),
    isInAppUrl && isShareableOpenTubeXRoute(linkRoute) &&
      usesInvidiousInstance(store.getters.getBackendPreference, store.getters.getBackendFallback) &&
      menuItem('Context Menu.Copy Invidious Link', 'Copy Invidious Link', () => copyToClipboard(transformOpenTubeXRouteUrl(linkRoute, false))),
    trimmedSelection.length > 0 && !isInAppUrl && !isEditable && !linkUrl.includes(selectionText) && !TIMESTAMP_PATTERN.test(linkText) && (searchable
      ? menuItem(
          'Context Menu.Search Selection in New Tab',
          `Search "${selectionLabel}" in a New Tab`,
          () => openInNewTab(`${appUrl}#/search/${encodeURIComponent(trimmedSelection)}`),
          { labelParameters: { selection: selectionLabel } }
        )
      : menuItem(
          'Context Menu.Selection Too Long',
          `"${selectionLabel}" is too long for search (> ${SEARCH_CHAR_LIMIT} chars)`,
          () => {},
          { labelParameters: { count: SEARCH_CHAR_LIMIT }, enabled: false }
        )),
    trimmedSelection.length > 0 && createExternalSearchItem(trimmedSelection)
  ].filter(Boolean)

  return collapseSeparators(items)
}
