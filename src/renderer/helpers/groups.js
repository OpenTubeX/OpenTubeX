import { TAB_GROUP_ICONS } from '../../tabGroupIcons.js'

// Helpers shared by subscription and playlist groups

// The tab group icons, except the default one that stands for the tab organizer
export const GROUP_ICONS = TAB_GROUP_ICONS.filter(icon => icon !== 'layer-group')

// Long enough for any single emoji, such as flags and ZWJ sequences
export const MAX_EMOJI_LENGTH = 32

/**
 * A GROUP_ICONS value or a custom emoji
 * @typedef {string | { type: 'emoji', value: string }} GroupIcon
 */

/**
 * @param {unknown} icon
 * @returns {{ icon?: GroupIcon }}
 */
export function normalizeGroupIcon(icon) {
  if (GROUP_ICONS.includes(icon)) return { icon }
  if (icon?.type === 'emoji' && typeof icon.value === 'string' && icon.value !== '' &&
    icon.value.length <= MAX_EMOJI_LENGTH) {
    return { icon: { type: 'emoji', value: icon.value } }
  }
  return {}
}

/**
 * The icon prop for FtIcon
 * @param {GroupIcon | undefined | null} icon
 * @returns {[string, string] | { type: 'emoji', value: string } | null}
 */
export function getGroupIconProp(icon) {
  if (icon == null) return null
  return typeof icon === 'string' ? ['fas', icon] : icon
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
export function normalizeIds(value) {
  return Array.isArray(value)
    ? [...new Set(value.filter(id => typeof id === 'string' && id !== ''))]
    : []
}

/**
 * Applies an editor's membership changes to the saved members, so members
 * another window or device changed meanwhile stay as they are.
 * @param {string[]} savedIds
 * @param {string[]} addedIds
 * @param {string[]} removedIds
 * @returns {string[]}
 */
export function applyMemberChanges(savedIds, addedIds, removedIds) {
  const removed = new Set(removedIds)
  const kept = savedIds.filter(id => !removed.has(id))
  return [...kept, ...addedIds.filter(id => !kept.includes(id))]
}

/**
 * Groups arrive from sync and settings imports, so only well-formed ones are used.
 * @template {object} T
 * @param {unknown} value
 * @param {(group: any) => T} normalizeFields the group's other fields
 * @param {(id: string) => boolean} [isReservedId]
 * @returns {({ id: string, name: string, icon?: GroupIcon } & T)[]}
 */
export function normalizeGroups(value, normalizeFields, isReservedId = () => false) {
  if (!Array.isArray(value)) return []

  const ids = new Set()
  const groups = []
  for (const group of value) {
    if (group === null || typeof group !== 'object' ||
      typeof group.id !== 'string' || group.id === '' || ids.has(group.id) || isReservedId(group.id) ||
      typeof group.name !== 'string' || group.name.trim() === '') continue

    ids.add(group.id)
    groups.push({
      id: group.id,
      name: group.name.trim(),
      ...normalizeFields(group),
      ...normalizeGroupIcon(group.icon),
    })
  }
  return groups
}

/**
 * @template {{ name: string }} T
 * @param {T[]} groups
 * @param {Intl.Collator} collator
 * @returns {T[]}
 */
export function sortGroupsByName(groups, collator) {
  return groups.toSorted((a, b) => collator.compare(a.name, b.name))
}
