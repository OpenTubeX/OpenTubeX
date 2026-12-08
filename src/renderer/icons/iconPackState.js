import { computed, ref } from 'vue'
import { registerMappedIcons } from './registerMappedIcons.js'

export const ICON_PACKS = /** @type {const} */ ([
  'material',
  'remix',
])

/** @typedef {(typeof ICON_PACKS)[number]} IconPackId */

/** @type {Set<IconPackId>} */
const VALID_PACK_IDS = new Set(ICON_PACKS)

/**
 * @param {unknown} pack
 * @returns {pack is IconPackId}
 */
export function isIconPack(pack) {
  return typeof pack === 'string' && VALID_PACK_IDS.has(/** @type {IconPackId} */ (pack))
}

/** @type {import('vue').Ref<IconPackId>} */
const iconPack = ref('material')
let selectionSequence = 0

export const currentIconPack = computed(() => iconPack.value)

const STARTUP_ICON_PACK_KEY = 'opentubex-startup-icon-pack'

/**
 * Remembers the active icon pack so the next launch can start loading its
 * bundle before the settings datastore finishes reading.
 * @param {IconPackId} pack
 */
export function rememberStartupIconPack(pack) {
  if (!isIconPack(pack)) return
  try {
    localStorage.setItem(STARTUP_ICON_PACK_KEY, pack)
  } catch {
    // Startup still works when WebView storage is unavailable.
  }
}

/**
 * Starts loading the remembered (or default) icon pack in the background so it
 * overlaps with initial datastore reads.
 */
export function preloadStartupIconPack() {
  let pack = 'material'
  try {
    const saved = localStorage.getItem(STARTUP_ICON_PACK_KEY)
    if (isIconPack(saved)) pack = saved
  } catch {}
  registerMappedIcons(pack).catch(() => {})
}

/**
 * @param {IconPackId} pack
 * @returns {Promise<'applied' | 'superseded' | 'failed'>} whether the pack
 * became the active selection, a newer selection started meanwhile, or it
 * could not load
 */
export async function loadIconPack(pack) {
  if (!isIconPack(pack)) {
    return 'failed'
  }
  const sequence = ++selectionSequence
  try {
    await registerMappedIcons(pack)
  } catch (error) {
    if (sequence === selectionSequence) {
      console.error(`[icon-pack] failed to load ${pack}; keeping ${iconPack.value}`, error)
      return 'failed'
    }
    return 'superseded'
  }
  if (sequence !== selectionSequence) return 'superseded'
  iconPack.value = pack
  rememberStartupIconPack(pack)
  return 'applied'
}

/**
 * @param {IconPackId} pack
 * @returns {Promise<boolean>} whether the pack became the active selection
 */
export async function setIconPack(pack) {
  return await loadIconPack(pack) === 'applied'
}
