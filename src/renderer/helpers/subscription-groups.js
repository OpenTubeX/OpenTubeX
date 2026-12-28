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
 * @property {string[]} channelIds the keys of its channels on any platform: the ID of a YouTube channel,
 *   `getPlatformChannelKey` for other platforms, and `getRssFeedKey` for RSS feeds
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
 * Which channels a selected group shows, by their key in `channelIds`.
 * @param {string | null} groupId a group's ID, `UNGROUPED_SUBSCRIPTION_GROUP_ID`, or `null` for all channels
 * @param {SubscriptionGroup[]} groups
 * @returns {((key: string) => boolean) | null} `null` shows every channel
 */
export function createGroupFilter(groupId, groups) {
  if (groupId === null) return null
  if (groupId === UNGROUPED_SUBSCRIPTION_GROUP_ID) {
    const groupedKeys = new Set(groups.flatMap(group => group.channelIds))
    return key => !groupedKeys.has(key)
  }
  const keys = new Set(groups.find(group => group.id === groupId)?.channelIds)
  return key => keys.has(key)
}

/**
 * Like `createGroupFilter`, for the feeds of the Subscriptions page. In the All
 * feed (`groupId === null`), channels belonging exclusively to groups with
 * `showInAll === false` are excluded; ungrouped channels and channels in at
 * least one visible group stay included.
 * @type {typeof createGroupFilter}
 */
export function createFeedGroupFilter(groupId, groups) {
  if (groupId !== null) return createGroupFilter(groupId, groups)

  const hiddenKeys = new Set()
  const shownKeys = new Set()
  for (const group of groups) {
    const target = group.showInAll === false ? hiddenKeys : shownKeys
    for (const key of group.channelIds) target.add(key)
  }
  return hiddenKeys.size === 0 ? null : key => !hiddenKeys.has(key) || shownKeys.has(key)
}

/**
 * @template T
 * @param {T[]} channels
 * @param {ReturnType<typeof createGroupFilter>} isShown
 * @param {(channel: T) => string} getKey
 * @returns {T[]} `channels` itself when the group shows all of them
 */
export function filterByGroup(channels, isShown, getKey) {
  if (!isShown) return channels
  const shown = channels.filter(channel => isShown(getKey(channel)))
  return shown.length === channels.length ? channels : shown
}

/**
 * The selection whose feeds show the given channels: `null` for All when it
 * shows them, otherwise a group with all of them, or else with the first one.
 * @param {string[]} keys
 * @param {SubscriptionGroup[]} groups
 * @returns {string | null}
 */
export function findGroupShowing(keys, groups) {
  const isShownInAll = createFeedGroupFilter(null, groups)
  if (isShownInAll === null || keys.every(isShownInAll)) return null
  const members = groups.map(group => ({ id: group.id, keys: new Set(group.channelIds) }))
  return (members.find(group => keys.every(key => group.keys.has(key))) ??
    members.find(group => group.keys.has(keys[0])))?.id ?? null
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
