import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addChannelsToNamedGroups,
  filterSubscriptionsByGroup,
  filterSubscriptionsForFeed,
  filterUngroupedSubscriptions,
  formatExportedGroupNames,
  normalizeSubscriptionGroups,
  parseImportedGroupNames,
  sortSubscribedChannels,
  SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS,
  UNGROUPED_SUBSCRIPTION_GROUP_ID
} from '../../src/renderer/helpers/subscription-groups.js'
import { moveItemByVisibleOffset } from '../../src/orderedItems.js'
import { parseTakeoutSubscriptions } from '../../src/renderer/helpers/import/takeout.js'
import { loadGroupStoreModule } from '../helpers/group-store-module.mjs'

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

test('synced groups keep only well-formed entries and unique channel IDs', () => {
  assert.deepEqual(normalizeSubscriptionGroups(null), [])
  assert.deepEqual(normalizeSubscriptionGroups('[]'), [])
  assert.deepEqual(normalizeSubscriptionGroups([
    { id: 'music', name: ' Music ', channelIds: ['UCa', 'UCa', '', 3, 'UCb'], showInAll: true },
    { id: 'music', name: 'Duplicate ID', channelIds: [] },
    { id: 'blank', name: '   ', channelIds: [] },
    { id: '', name: 'No ID', channelIds: [] },
    { id: 'no-channels', name: 'No Channels', showInAll: 'false' },
    { id: 'hidden', name: 'Hidden', channelIds: ['UCc'], showInAll: false },
    // Names the Ungrouped tab
    { id: UNGROUPED_SUBSCRIPTION_GROUP_ID, name: 'Synced', channelIds: ['UCd'] },
    null,
    'group',
  ]), [
    { id: 'music', name: 'Music', channelIds: ['UCa', 'UCb'] },
    { id: 'no-channels', name: 'No Channels', channelIds: [] },
    { id: 'hidden', name: 'Hidden', channelIds: ['UCc'], showInAll: false },
  ])
})

test('synced group icons keep known icons and custom emojis', () => {
  const icons = normalizeSubscriptionGroups([
    { icon: 'newspaper' },
    { icon: { type: 'emoji', value: '🏴󠁧󠁢󠁳󠁣󠁴󠁿' } },
    { icon: 'layer-group' },
    { icon: 'unknown-icon' },
    { icon: { type: 'emoji', value: '' } },
    { icon: { type: 'emoji', value: 'x'.repeat(33) } },
    { icon: { type: 'image', value: 'data:image/png;base64,' } },
  ].map((group, index) => ({ id: `${index}`, name: `Group ${index}`, ...group }))).map(group => group.icon)

  assert.deepEqual(icons, ['newspaper', { type: 'emoji', value: '🏴󠁧󠁢󠁳󠁣󠁴󠁿' }, undefined, undefined, undefined, undefined, undefined])
})

test('a group limits subscriptions to its channels without changing their order', () => {
  const subscriptions = [{ id: 'UCa' }, { id: 'UCb' }, { id: 'UCc' }]
  assert.equal(filterSubscriptionsByGroup(subscriptions, null), subscriptions)
  assert.deepEqual(
    filterSubscriptionsByGroup(subscriptions, { id: 'g', name: 'G', channelIds: ['UCc', 'UCa', 'UCx'] }),
    [{ id: 'UCa' }, { id: 'UCc' }]
  )
})

test('the Ungrouped view keeps the channels in no group, including those of groups hidden from All', () => {
  const subscriptions = [{ id: 'UCa' }, { id: 'UCb' }, { id: 'UCc' }, { id: 'UCd' }]
  const groups = [
    { id: 'music', name: 'Music', channelIds: ['UCa'] },
    { id: 'hidden', name: 'Hidden', channelIds: ['UCc'], showInAll: false },
  ]
  assert.deepEqual(filterUngroupedSubscriptions(subscriptions, groups), [{ id: 'UCb' }, { id: 'UCd' }])
})

test('groups hidden from All exclude only channels not in any visible group', () => {
  const subscriptions = [{ id: 'UCa' }, { id: 'UCb' }, { id: 'UCc' }, { id: 'UCd' }, { id: 'UCu' }]
  const visible = { id: 'visible', name: 'Visible', channelIds: ['UCa', 'UCb'] }
  const hidden1 = { id: 'hidden1', name: 'Hidden 1', channelIds: ['UCb', 'UCc', 'UCd'], showInAll: false }
  const hidden2 = { id: 'hidden2', name: 'Hidden 2', channelIds: ['UCd'], showInAll: false }

  // No hidden groups keeps the original array reference
  assert.equal(filterSubscriptionsForFeed(subscriptions, null, [visible]), subscriptions)
  // A hidden group whose channels are all in another visible group or outside the profile also keeps the reference
  assert.equal(
    filterSubscriptionsForFeed(subscriptions, null, [visible, { id: 'h', name: 'H', channelIds: ['UCb', 'UCother'], showInAll: false }]),
    subscriptions
  )
  // In All: UCb stays (also in visible), UCu stays (ungrouped), UCc & UCd are excluded (exclusively in hidden groups)
  assert.deepEqual(
    filterSubscriptionsForFeed(subscriptions, null, [visible, hidden1, hidden2]),
    [{ id: 'UCa' }, { id: 'UCb' }, { id: 'UCu' }]
  )
  // Selecting a hidden group directly still shows its channels
  assert.deepEqual(
    filterSubscriptionsForFeed(subscriptions, hidden1, [visible, hidden1, hidden2]),
    [{ id: 'UCb' }, { id: 'UCc' }, { id: 'UCd' }]
  )
})

test('subscribed channels sort by name or the saved custom order', () => {
  const channels = [
    { id: 'UCc', name: 'charlie' },
    { id: 'UCa', name: 'Alpha' },
    { id: 'UCn', name: 'New' },
    { id: 'UCb', name: 'Bravo' },
    { id: 'UCm', name: 'Missing name' },
  ]
  const ids = sortBy => sortSubscribedChannels(channels, sortBy, ['UCb', 'UCgone', 'UCc', 'UCa'], collator)
    .map(channel => channel.id)

  assert.deepEqual(ids(SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.NameAscending), ['UCa', 'UCb', 'UCc', 'UCm', 'UCn'])
  assert.deepEqual(ids(SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.NameDescending), ['UCn', 'UCm', 'UCc', 'UCb', 'UCa'])
  // Channels missing from the saved order, such as new subscriptions, come last by name
  assert.deepEqual(ids(SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.Custom), ['UCb', 'UCc', 'UCa', 'UCm', 'UCn'])
  assert.deepEqual(ids('unknown'), ['UCa', 'UCb', 'UCc', 'UCm', 'UCn'])
  // Subscribing appends, so the last channels were added last
  assert.deepEqual(ids(SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.RecentlyAdded), ['UCm', 'UCb', 'UCn', 'UCa', 'UCc'])

  // Channels without a known upload come last, by name
  const uploads = new Map([['UCc', 3000], ['UCa', 1000], ['UCn', 2000]])
  const byUpload = sortBy => sortSubscribedChannels(channels, sortBy, [], collator, channel => uploads.get(channel.id) ?? null)
    .map(channel => channel.id)
  assert.deepEqual(byUpload(SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.LastUploadNewest), ['UCc', 'UCn', 'UCa', 'UCb', 'UCm'])
  assert.deepEqual(byUpload(SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS.LastUploadOldest), ['UCa', 'UCn', 'UCc', 'UCb', 'UCm'])
})

test('moving a channel within a group keeps hidden channels in place', () => {
  const order = ['UCa', 'UChidden', 'UCb', 'UCc']
  const visible = ['UCa', 'UCb', 'UCc']
  assert.deepEqual(moveItemByVisibleOffset(order, visible, 'UCc', -1), ['UCa', 'UChidden', 'UCc', 'UCb'])
  assert.deepEqual(moveItemByVisibleOffset(order, visible, 'UCa', 1), ['UChidden', 'UCb', 'UCa', 'UCc'])
})

test('group edits apply to the saved groups, so edits from other windows and devices stay', async () => {
  const { actions } = await loadGroupStoreModule('subscription-groups.js', {
    normalizeSubscriptionGroups,
    filterSubscriptionsByGroup,
    filterSubscriptionsForFeed,
    filterUngroupedSubscriptions,
    UNGROUPED_SUBSCRIPTION_GROUP_ID,
  })
  let saved = []
  let saves = 0
  let pinnedIds = ['news', 'other']
  const commits = []
  // Every window's store reads and writes the same saved groups
  const store = {
    state: {},
    getters: { get getSubscriptionGroupList() { return normalizeSubscriptionGroups(saved) } },
    commit: (mutation, value) => commits.push([mutation, value]),
    dispatch: async (action, update) => {
      if (action === 'updatePinnedSubscriptionGroupIds') {
        pinnedIds = update(pinnedIds)
      } else {
        saves++
        saved = update(saved)
      }
      return true
    }
  }

  const id = await actions.createSubscriptionGroup(store, { name: 'Music', channelIds: [] })
  // Two windows that both showed the empty group each add a channel
  await actions.setChannelInSubscriptionGroup(store, { groupId: id, channelId: 'UCa', included: true })
  await actions.setChannelInSubscriptionGroup(store, { groupId: id, channelId: 'UCb', included: true })
  assert.deepEqual(structuredClone(saved).map(group => group.channelIds), [['UCa', 'UCb']])

  // Saving a group that another device deleted meanwhile keeps the edits
  const news = { id: 'news', name: 'News', channelIds: ['UCc'] }
  saved = [news]
  const edited = { id, name: 'Songs', channelIds: ['UCa'] }
  await actions.saveSubscriptionGroup(store, { group: edited, addedIds: ['UCa'], removedIds: [] })
  assert.deepEqual(structuredClone(saved), [news, edited])

  // An editor that removed UCa and added UCe keeps UCd, which another window added meanwhile
  saved = [news, { ...edited, channelIds: ['UCa', 'UCd'] }]
  await actions.saveSubscriptionGroup(store, { group: { ...edited, channelIds: ['UCe'] }, addedIds: ['UCe'], removedIds: ['UCa'] })
  assert.deepEqual(structuredClone(saved), [news, { ...edited, channelIds: ['UCd', 'UCe'] }])

  // Selected channels change in one save, which keeps the others of the group
  saved = [news]
  await actions.setChannelsInSubscriptionGroup(store, { groupId: 'news', memberIds: ['UCa', 'UCc', 'UCa', 'UCb'], included: true })
  assert.deepEqual(structuredClone(saved), [{ ...news, channelIds: ['UCc', 'UCa', 'UCb'] }])
  await actions.setChannelsInSubscriptionGroup(store, { groupId: 'news', memberIds: ['UCa', 'UCc', 'UCx'], included: false })
  assert.deepEqual(structuredClone(saved), [{ ...news, channelIds: ['UCb'] }])
  // A change that's already saved isn't saved again, which sync would count as an edit
  const savesBefore = saves
  await actions.setChannelsInSubscriptionGroup(store, { groupId: 'news', memberIds: ['UCb'], included: true })
  assert.equal(saves, savesBefore)

  // Deleting the last group ends the Ungrouped filter, so a later first group doesn't bring it back
  store.state.activeSubscriptionGroupId = UNGROUPED_SUBSCRIPTION_GROUP_ID
  await actions.deleteSubscriptionGroup(store, 'news')
  assert.deepEqual(commits.at(-1), ['setActiveSubscriptionGroupId', null])
  // and unpins it from the navigation, keeping the other pins
  assert.deepEqual(pinnedIds, ['other'])
})

test('imported CSV group columns add channels to existing groups and create missing ones', () => {
  const content = [
    'Channel Id,Channel Url,Channel Title,Groups',
    'UCa,https://www.youtube.com/channel/UCa,"Channel, A","tech; Web Design ;"',
    'UCb,https://www.youtube.com/channel/UCb,Channel B,',
    'UCc,https://www.youtube.com/channel/UCc,Channel C,Tech',
  ].join('\r\n')
  const channels = parseTakeoutSubscriptions({ path: 'subscriptions.csv', content })
  assert.deepEqual(channels.map(({ name, groups }) => [name, groups]), [
    ['Channel, A', ['tech', 'Web Design']],
    ['Channel B', []],
    ['Channel C', ['Tech']],
  ])

  let nextId = 0
  const groups = addChannelsToNamedGroups([{ id: 'tech', name: 'Tech', channelIds: ['UCc', 'UCz'], icon: 'code', showInAll: false }], channels, () => `new-${nextId++}`)
  assert.deepEqual(groups, [
    { id: 'tech', name: 'Tech', channelIds: ['UCc', 'UCz', 'UCa'], icon: 'code', showInAll: false },
    { id: 'new-0', name: 'Web Design', channelIds: ['UCa'] },
  ])
})

test('exported group names read back unchanged', () => {
  const names = ['News;Tech', 'Q & A, more', 'C:\\Videos', 'Ends with \\', '\\;', 'Music']
  assert.deepEqual(parseImportedGroupNames([formatExportedGroupNames(names)]), names)
  // Lists written by hand
  assert.deepEqual(parseImportedGroupNames(['Tech; News;;', '', 'A\\B']), ['Tech', 'News', 'A\\B'])
})
