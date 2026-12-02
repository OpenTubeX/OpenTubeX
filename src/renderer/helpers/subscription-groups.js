import { TAB_GROUP_ICONS } from '../../tabGroupIcons.js'

// The tab group icons, except the default one that stands for the tab organizer
export const SUBSCRIPTION_GROUP_ICONS = TAB_GROUP_ICONS.filter(icon => icon !== 'layer-group')

// Long enough for any single emoji, such as flags and ZWJ sequences
export const MAX_EMOJI_LENGTH = 32

export const SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS = {
  NameAscending: 'name_ascending',
  NameDescending: 'name_descending',
  Custom: 'custom',
}

/**
 * A SUBSCRIPTION_GROUP_ICONS value or a custom emoji
 * @typedef {string | { type: 'emoji', value: string }} SubscriptionGroupIcon
 */

/**
 * @typedef {object} SubscriptionGroup
 * @property {string} id
 * @property {string} name
 * @property {string[]} channelIds
 * @property {SubscriptionGroupIcon} [icon]
 * @property {boolean} [showInAll] whether this group's channels appear in the All subscription feed (defaults to true)
 */

/**
 * Groups arrive from sync and settings imports, so only well-formed ones are used.
 * @param {unknown} value
 * @returns {SubscriptionGroup[]}
 */
export function normalizeSubscriptionGroups(value) {
  if (!Array.isArray(value)) return []

  const ids = new Set()
  const groups = []
  for (const group of value) {
    if (group === null || typeof group !== 'object' ||
      typeof group.id !== 'string' || group.id === '' || ids.has(group.id) ||
      typeof group.name !== 'string' || group.name.trim() === '') continue

    ids.add(group.id)
    groups.push({
      id: group.id,
      name: group.name.trim(),
      channelIds: normalizeChannelIds(group.channelIds),
      ...normalizeSubscriptionGroupIcon(group.icon),
      ...(group.showInAll === false ? { showInAll: false } : {}),
    })
  }
  return groups
}

/**
 * @param {unknown} icon
 * @returns {{ icon?: SubscriptionGroupIcon }}
 */
function normalizeSubscriptionGroupIcon(icon) {
  if (SUBSCRIPTION_GROUP_ICONS.includes(icon)) return { icon }
  if (icon?.type === 'emoji' && typeof icon.value === 'string' && icon.value !== '' &&
    icon.value.length <= MAX_EMOJI_LENGTH) {
    return { icon: { type: 'emoji', value: icon.value } }
  }
  return {}
}

/**
 * The icon prop for FtIcon
 * @param {SubscriptionGroupIcon | undefined | null} icon
 * @returns {[string, string] | { type: 'emoji', value: string } | null}
 */
export function getSubscriptionGroupIconProp(icon) {
  if (icon == null) return null
  return typeof icon === 'string' ? ['fas', icon] : icon
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
export function normalizeChannelIds(value) {
  return Array.isArray(value)
    ? [...new Set(value.filter(id => typeof id === 'string' && id !== ''))]
    : []
}

/**
 * @param {SubscriptionGroup[]} groups
 * @param {Intl.Collator} collator
 */
export function sortSubscriptionGroups(groups, collator) {
  return groups.toSorted((a, b) => collator.compare(a.name, b.name))
}

/**
 * @template {{ id: string }} T
 * @param {T[]} subscriptions
 * @param {SubscriptionGroup | null} group
 * @returns {T[]}
 */
export function filterSubscriptionsByGroup(subscriptions, group) {
  if (group == null) return subscriptions

  const channelIds = new Set(group.channelIds)
  return subscriptions.filter(channel => channelIds.has(channel.id))
}

/**
 * Subscriptions shown by the Subscriptions feeds for the active group.
 * In the All feed (`group == null`), channels belonging exclusively to groups
 * with `showInAll === false` are excluded; ungrouped channels and channels in
 * at least one visible group stay included.
 * @template {{ id: string }} T
 * @param {T[]} subscriptions
 * @param {SubscriptionGroup | null} group
 * @param {SubscriptionGroup[]} [groups]
 * @returns {T[]}
 */
export function filterSubscriptionsForFeed(subscriptions, group, groups = []) {
  if (group != null) return filterSubscriptionsByGroup(subscriptions, group)

  const hiddenChannelIds = new Set()
  const shownChannelIds = new Set()
  for (const candidate of groups) {
    const target = candidate.showInAll === false ? hiddenChannelIds : shownChannelIds
    for (const channelId of candidate.channelIds) {
      target.add(channelId)
    }
  }
  if (hiddenChannelIds.size === 0) return subscriptions

  const isHidden = channel => hiddenChannelIds.has(channel.id) && !shownChannelIds.has(channel.id)
  return subscriptions.some(isHidden)
    ? subscriptions.filter(channel => !isHidden(channel))
    : subscriptions
}

/**
 * @template {{ id: string, name?: string }} T
 * @param {T[]} channels
 * @param {string} sortBy a SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS value
 * @param {string[]} customOrder channel IDs in the custom order
 * @param {Intl.Collator} collator
 * @returns {T[]}
 */
export function sortSubscribedChannels(channels, sortBy, customOrder, collator) {
  const compareNames = (a, b) => collator.compare(a.name ?? '', b.name ?? '')

  if (sortBy === SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.Custom) {
    const positions = new Map(customOrder.map((id, index) => [id, index]))
    // Channels missing from the saved order, such as new subscriptions, come last.
    return channels.toSorted((a, b) => {
      return (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity) || compareNames(a, b)
    })
  }

  if (sortBy === SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.NameDescending) {
    return channels.toSorted((a, b) => compareNames(b, a))
  }

  return channels.toSorted(compareNames)
}

/**
 * The group names of an imported subscription. A cell can list several
 * groups, separated by semicolons.
 * @param {string[]} cells
 * @returns {string[]}
 */
export function parseImportedGroupNames(cells) {
  return [...new Set(cells.flatMap(cell => cell.split(';')).map(name => name.trim()).filter(name => name !== ''))]
}

/**
 * Adds imported channels to the groups they name. Names match existing groups
 * regardless of case, and missing groups are created.
 * @param {SubscriptionGroup[]} groups
 * @param {{ id: string, groups?: string[] }[]} channels
 * @param {() => string} createId
 * @returns {SubscriptionGroup[]}
 */
export function addChannelsToNamedGroups(groups, channels, createId = () => crypto.randomUUID()) {
  const result = groups.map(group => ({ ...group, channelIds: [...group.channelIds] }))
  const byName = new Map(result.map(group => [group.name.toLowerCase(), group]))
  for (const channel of channels) {
    for (const name of channel.groups ?? []) {
      // The group editor limits names to 255 characters
      const groupName = name.slice(0, 255)
      let group = byName.get(groupName.toLowerCase())
      if (group === undefined) {
        group = { id: createId(), name: groupName, channelIds: [] }
        result.push(group)
        byName.set(groupName.toLowerCase(), group)
      }
      if (!group.channelIds.includes(channel.id)) group.channelIds.push(channel.id)
    }
  }
  return result
}
