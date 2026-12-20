import { addIcon } from '@iconify/vue/offline'
import { ref } from 'vue'

import { CUSTOM_ICONS } from './customIcons.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * Register the pre-extracted Iconify glyphs used by the selected icon pack.
 * Project-specific glyphs stay registered as `otx:*` fallbacks; both packs use
 * native playlist/tab icons where mappings are available.
 */
const PACK_LOADERS = {
  material: () => import('./iconifyBundles/material.json'),
  remix: () => import('./iconifyBundles/remix.json')
}

const packPromises = new Map()
/** @type {Map<string, { body: string, width?: number, height?: number, left?: number, top?: number }>} */
const loadedIcons = new Map()
/** @type {Map<string, SVGSVGElement>} */
const svgTemplateCache = new Map()
/** @type {SVGSVGElement | null} */
let svgParser = null
/** Changes whenever a pack finishes loading, so that `getLoadedIconData` callers rerun */
const loadedPackCount = ref(0)
let customIconsRegistered = false

function registerCustomIcons() {
  if (customIconsRegistered) return
  customIconsRegistered = true

  for (const [name, data] of Object.entries(CUSTOM_ICONS)) {
    const id = `otx:${name}`
    addIcon(id, data)
    loadedIcons.set(id, data)
  }
}

async function loadAndRegisterPack(pack) {
  const module = await PACK_LOADERS[pack]()
  const bundle = module.default
  for (const [id, data] of Object.entries(bundle)) {
    addIcon(id, data)
    loadedIcons.set(id, data)
  }
  loadedPackCount.value++

  registerCustomIcons()
}

/**
 * Load and register only the selected pack.
 * @param {import('./iconPackState').IconPackId} pack
 * @returns {Promise<void>}
 */
export function registerMappedIcons(pack) {
  registerCustomIcons()
  if (!PACK_LOADERS[pack]) return Promise.reject(new Error(`Unknown icon pack: ${pack}`))

  if (!packPromises.has(pack)) {
    const promise = loadAndRegisterPack(pack).catch(error => {
      packPromises.delete(pack)
      throw error
    })
    packPromises.set(pack, promise)
  }
  return packPromises.get(pack)
}

/**
 * The glyph of a loaded pack, for images drawn outside of `FtIcon`.
 * The app mounts before the default pack loads, so reactive callers rerun once it does.
 * @param {string | null} id an Iconify id
 * @returns {{ body: string, width?: number, height?: number } | null}
 */
export function getLoadedIconData(id) {
  // Reading the count makes reactive callers depend on it
  if (loadedPackCount.value === 0 || !id) {
    return null
  }
  return loadedIcons.get(id) ?? null
}

/**
 * Returns a cached detached SVG element for `id` so `FtIcon` can clone it
 * instead of mounting a nested Iconify component and parsing `innerHTML` on
 * every icon instance.
 * @param {string | null} id an Iconify id
 * @returns {SVGSVGElement | null}
 */
export function getIconSvgTemplate(id) {
  if (!id) return null
  const cached = svgTemplateCache.get(id)
  if (cached !== undefined) return cached

  // Track pack load progress while the glyph is not cached yet so callers
  // re-evaluate once its bundle finishes loading.
  loadedPackCount.value // eslint-disable-line no-unused-expressions
  const data = loadedIcons.get(id)
  if (!data || typeof data.body !== 'string' || typeof document === 'undefined') {
    return null
  }

  if (svgParser === null) {
    svgParser = document.createElementNS(SVG_NS, 'svg')
  }
  svgParser.innerHTML = data.body

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('xmlns', SVG_NS)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('role', 'img')
  svg.setAttribute('width', '1em')
  svg.setAttribute('height', '1em')
  svg.setAttribute('viewBox', `${data.left ?? 0} ${data.top ?? 0} ${data.width ?? 16} ${data.height ?? 16}`)
  svg.setAttribute('class', 'ft-icon__glyph')
  while (svgParser.firstChild) {
    svg.appendChild(svgParser.firstChild)
  }

  svgTemplateCache.set(id, svg)
  return svg
}
