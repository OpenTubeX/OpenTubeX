import { normalizeGroups, normalizeIds } from './groups.js'

export const SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS = {
  NameAscending: 'name_ascending',
  NameDescending: 'name_descending',
  Custom: 'custom',
  // By the last upload that OpenTubeX knows of, channels without one last
  LastUploadNewest: 'last_upload_descending',
  LastUploadOldest: 'last_upload_ascending',
  // Subscriptions keep no date, so this follows the order they were added in
  RecentlyAdded: 'recently_added',
}

/** Selects the subscriptions that are in no group */
export const UNGROUPED_SUBSCRIPTION_GROUP_ID = 'ungrouped'

/**
 * @typedef {object} SubscriptionGroup
 * @property {string} id
 * @property {string} name
 * @property {string[]} channelIds
 * @property {import('./groups.js').GroupIcon} [icon]
 * @property {boolean} [showInAll] whether this group's channels appear in the All subscription feed (defaults to true)
 */

/**
 * Groups arrive from sync and settings imports, so only well-formed ones are used.
 * @param {unknown} value
 * @returns {SubscriptionGroup[]}
 */
export function normalizeSubscriptionGroups(value) {
  return normalizeGroups(value, group => ({
    channelIds: normalizeIds(group.channelIds),
    ...(group.showInAll === false ? { showInAll: false } : {}),
  }), id => id === UNGROUPED_SUBSCRIPTION_GROUP_ID)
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
 * @template {{ id: string }} T
 * @param {T[]} subscriptions
 * @param {SubscriptionGroup[]} groups
 * @returns {T[]} the subscriptions that are in none of the groups
 */
export function filterUngroupedSubscriptions(subscriptions, groups) {
  const groupedIds = new Set(groups.flatMap(group => group.channelIds))
  return subscriptions.filter(channel => !groupedIds.has(channel.id))
}

/**
 * The groups of each channel, in the order of `groups`.
 * @param {SubscriptionGroup[]} groups
 * @returns {Map<string, SubscriptionGroup[]>}
 */
export function getGroupsByChannelId(groups) {
  /** @type {Map<string, SubscriptionGroup[]>} */
  const groupsByChannelId = new Map()
  for (const group of groups) {
    for (const channelId of group.channelIds) {
      const channelGroups = groupsByChannelId.get(channelId)
      if (channelGroups === undefined) {
        groupsByChannelId.set(channelId, [group])
      } else {
        channelGroups.push(group)
      }
    }
  }
  return groupsByChannelId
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
 * @param {T[]} channels in the order they were added
 * @param {string} sortBy a SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS value
 * @param {string[]} customOrder channel IDs in the custom order
 * @param {Intl.Collator} collator
 * @param {(channel: T) => number | null} [lastUpload] when each channel last uploaded, for those sorts
 * @returns {T[]}
 */
export function sortSubscribedChannels(channels, sortBy, customOrder, collator, lastUpload = () => null) {
  const compareNames = (a, b) => collator.compare(a.name ?? '', b.name ?? '')

  if (sortBy === SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.LastUploadNewest || sortBy === SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.LastUploadOldest) {
    const direction = sortBy === SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.LastUploadNewest ? -1 : 1
    return channels.toSorted((a, b) => {
      const first = lastUpload(a)
      const second = lastUpload(b)
      if (first === null || second === null) return (first === null) - (second === null) || compareNames(a, b)
      return direction * (first - second) || compareNames(a, b)
    })
  }

  // Subscribing appends a channel to the profile's list
  if (sortBy === SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.RecentlyAdded) {
    return channels.toReversed()
  }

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
 * A cell that lists the groups of an exported subscription, which
 * `parseImportedGroupNames` reads. Backslashes escape semicolons in names.
 * @param {string[]} names
 */
export function formatExportedGroupNames(names) {
  return names.map(name => name.replaceAll(/[\\;]/g, String.raw`\$&`)).join(';')
}

/**
 * The group names of an imported subscription. A cell can list several
 * groups, separated by semicolons.
 * @param {string[]} cells
 * @returns {string[]}
 */
export function parseImportedGroupNames(cells) {
  const names = cells.flatMap(cell => cell.match(/(?:\\[\\;]|[^;])+/g) ?? [])
    .map(name => name.replaceAll(/\\([\\;])/g, '$1').trim())
  return [...new Set(names.filter(name => name !== ''))]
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
