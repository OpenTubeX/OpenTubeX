import assert from 'node:assert/strict'
import test from 'node:test'
import { DBActions, SyncEvents } from '../../src/constants.js'
import * as datastoreApi from '../../src/datastores/opentubex/api.js'
import {
  applySyncEvent,
  dispatchDatastoreAction,
  installDatastoreProxy,
  SEEN_MARKS_SYNC_EVENT,
  serializeDatastoreError,
  throwDatastoreError,
} from '../../src/datastores/opentubex/protocol.js'
import { seenMarksSettingId } from '../../src/subscriptionSeenMarkSettings.js'

// Each datastore method OpenTubeX added runs in the main process and tells the
// other windows what changed. A wrong broadcast leaves them stale, or lets a
// later write clobber them, so these cases record what each method sent
// before the methods became tables.

const { GENERAL } = SyncEvents
const upsert = data => ({ event: GENERAL.UPSERT, data })
const overwrite = data => ({ event: GENERAL.OVERWRITE, data })
const historyUpdates = updates => ({ event: 'applySyncChanges', data: { insertions: [], updates, deletions: [] } })
const now = Date.now()
const channelId = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const otherChannelId = 'UCbbbbbbbbbbbbbbbbbbbbbb'
const accountRating = { _id: 'sign-in\n\ncomment\nitem', signInId: 'sign-in', pageId: '', kind: 'comment', itemId: 'item', rating: 'LIKE', count: 3, includesOwn: false, ratedAt: now }

/**
 * @typedef {object} RecordedCase
 * @property {string} name
 * @property {unknown[]} [args]
 * @property {unknown} [data] the request's data, `args` by default
 * @property {unknown} [result] what the base handler returns
 * @property {Record<string, (...args: any[]) => unknown>} [store] base handler methods the method calls
 * @property {Record<string, unknown>} [context]
 * @property {string | null} [scope]
 * @property {unknown[][]} [calls] the base handler calls, by name and arguments
 * @property {object[]} [broadcasts]
 * @property {unknown[][]} [seenMarks]
 * @property {unknown} [reply]
 * @property {RegExp} [rejects] the `TypeError` an invalid request throws, before any call
 */

/** @type {Record<string, Record<string, RecordedCase[]>>} */
const recorded = {
  settings: {
    mergeSeenVideos: [{
      name: 'merges the marks of the request’s data scope and sends their changes',
      scope: 'separate',
      args: [{ seen: ['a'] }],
      result: { changed: 1 },
      calls: [['mergeSeenVideos', [{ seen: ['a'] }, 'separate']]],
      seenMarks: [[seenMarksSettingId('subscriptionSeenVideos', 'separate'), { changed: 1 }]],
      reply: { changed: 1 },
    }],
    mergeSeenPosts: [{
      name: 'merges the shared marks',
      args: [{ seen: ['p'] }],
      result: { changed: 2 },
      calls: [['mergeSeenPosts', [{ seen: ['p'] }, null]]],
      seenMarks: [[seenMarksSettingId('subscriptionSeenPosts', null), { changed: 2 }]],
      reply: { changed: 2 },
    }],
    mergeSeenRssItems: [{
      name: 'merges the marks every profile shares',
      args: [{ seen: ['r'] }],
      result: { changed: 3 },
      calls: [['mergeSeenRssItems', [{ seen: ['r'] }]]],
      seenMarks: [['rssFeedSeenItems', { changed: 3 }]],
      reply: { changed: 3 },
    }],
    findValueIfNewer: [{
      name: 'reads a value saved after the known revision',
      args: ['syncServerSnapshot', 3],
      store: { _findOne: async () => ({ _id: 'syncServerSnapshot', value: '{}' }) },
      context: { settingRevision: () => 4 },
      calls: [['settingRevision', ['syncServerSnapshot']], ['_findOne', ['syncServerSnapshot']]],
      reply: { revision: 4, value: '{}' },
    }, {
      name: 'reads nothing when the known revision is the latest',
      args: ['syncServerSnapshot', 4],
      context: { settingRevision: () => 4 },
      calls: [['settingRevision', ['syncServerSnapshot']]],
      reply: null,
    }],
    findValue: [{
      name: 'reads one value',
      args: ['theme'],
      store: { _findOne: async () => ({ _id: 'theme', value: 'dark' }) },
      calls: [['_findOne', ['theme']]],
      reply: 'dark',
    }, {
      name: 'reads nothing for an ID that is no string',
      args: [5],
      calls: [],
      reply: undefined,
    }],
    delete: [{
      name: 'resets a setting the renderer may write',
      args: ['contextMenuSearchEngines'],
      context: { canRendererWriteSetting: () => true },
      calls: [['delete', ['contextMenuSearchEngines']], ['onSettingDeleted', ['contextMenuSearchEngines']]],
      reply: null,
    }, {
      name: 'refuses a setting the renderer may not write',
      args: ['backupFolder'],
      context: { canRendererWriteSetting: () => false },
      calls: [],
      reply: null,
    }],
  },

  history: {
    updateSubscriptionState: [{
      name: 'sends nothing when no record changed',
      args: [{ records: [] }],
      result: { records: [] },
      calls: [['updateSubscriptionState', [{ records: [] }]]],
      reply: { records: [] },
    }, {
      name: 'sends one changed record as an upsert, with the seen marks of the scope',
      scope: 'separate',
      args: [{ records: [{ videoId: 'a' }] }],
      result: { records: [{ videoId: 'a', isWatched: true }], seenVideos: { changed: 1 } },
      broadcasts: [upsert({ videoId: 'a', isWatched: true })],
      seenMarks: [[seenMarksSettingId('subscriptionSeenVideos', 'separate'), { changed: 1 }]],
    }, {
      name: 'sends several changed records as updates',
      args: [{ records: [] }],
      result: { records: [{ videoId: 'a' }, { videoId: 'b' }], seenVideos: null },
      broadcasts: [historyUpdates([{ videoId: 'a' }, { videoId: 'b' }])],
    }],
    removeDuplicates: [{
      name: 'reads the history, which removes duplicates',
      result: [{ videoId: 'a' }],
      calls: [['find', []]],
      reply: [{ videoId: 'a' }],
    }],
    mergeBackup: [{
      name: 'sends the merged records and replies with their text',
      args: [[{ videoId: 'a' }]],
      result: [{ videoId: 'a', timeWatched: 2 }],
      calls: [['mergeBackup', [[{ videoId: 'a' }]]]],
      broadcasts: [historyUpdates([{ videoId: 'a', timeWatched: 2 }])],
      reply: '[{"videoId":"a","timeWatched":2}]',
    }],
    importRecords: [{
      name: 'sends the imported records and replies with their text',
      args: [[{ videoId: 'a' }], 'keepNewer'],
      result: [{ videoId: 'a' }],
      calls: [['importRecords', [[{ videoId: 'a' }], 'keepNewer']]],
      broadcasts: [historyUpdates([{ videoId: 'a' }])],
      reply: '[{"videoId":"a"}]',
    }],
    applySyncChanges: [{
      name: 'leaves out insertions the datastore kept a newer record of',
      args: [{ insertions: [{ videoId: 'kept' }, { videoId: 'new' }], updates: [{ videoId: 'u' }], deletions: ['d'] }],
      result: ['kept', 'kept'],
      broadcasts: [{ event: 'applySyncChanges', data: { insertions: [{ videoId: 'new' }], updates: [{ videoId: 'u' }], deletions: ['d'] } }],
      reply: ['kept'],
    }, {
      name: 'sends every change when none was skipped',
      args: [{ insertions: [{ videoId: 'new' }], updates: [], deletions: [] }],
      result: [],
      broadcasts: [{ event: 'applySyncChanges', data: { insertions: [{ videoId: 'new' }], updates: [], deletions: [] } }],
      reply: [],
    }],
    deleteOlderThan: [
      ...[-1, Number.NaN, now + 60_000, '1000'].map(cutoff => ({
        name: `refuses the cutoff ${String(cutoff)}`,
        args: [cutoff],
        rejects: /^invalid history cutoff$/,
      })),
      {
        name: 'keeps playing videos and sends the deleted ones',
        args: [1000],
        context: { getPlayingVideoIds: () => ['playing'] },
        result: ['old'],
        calls: [['deleteOlderThan', [1000, ['playing']]]],
        broadcasts: [{ event: GENERAL.DELETE_MULTIPLE, data: ['old'] }],
        reply: ['old'],
      },
      {
        name: 'sends nothing when nothing was deleted',
        args: [0],
        context: { getPlayingVideoIds: () => [] },
        result: [],
        reply: [],
      },
    ],
  },

  watchStats: {
    find: [{ name: 'reads every day', result: [{ date: '2026-01-01' }], calls: [['find', []]], reply: [{ date: '2026-01-01' }] }],
    mergeBackup: [{
      name: 'sends the merged statistics',
      args: [{ records: [] }],
      result: { records: [{ date: '2026-01-01' }], adjustment: null },
      broadcasts: [overwrite({ records: [{ date: '2026-01-01' }], adjustment: null })],
    }],
    addWatchTime: [{
      name: 'sends the watch time with its normalized channel',
      args: ['2026-01-01', 30, { id: channelId, name: 'Channel', videoId: 'video', extra: true }],
      result: { ignored: true },
      calls: [['addWatchTime', ['2026-01-01', 30, { id: channelId, name: 'Channel', videoId: 'video' }]]],
      broadcasts: [{ event: 'addWatchTime', data: { date: '2026-01-01', seconds: 30, source: { id: channelId, name: 'Channel', videoId: 'video' } } }],
      reply: null,
    }, {
      name: 'sends watch time without a channel',
      args: ['2026-01-01', 5],
      calls: [['addWatchTime', ['2026-01-01', 5, null]]],
      broadcasts: [{ event: 'addWatchTime', data: { date: '2026-01-01', seconds: 5, source: null } }],
      reply: null,
    }],
    migrateHistory: [{ name: 'sends nothing', result: true, reply: true }],
    getHistoricalAdjustment: [{ name: 'sends nothing', result: { defaultSpeed: 1 }, reply: { defaultSpeed: 1 } }],
    adjustHistoricalWatchTime: [{
      name: 'sends the adjusted days',
      args: [1.5, { [channelId]: 2 }],
      result: { records: [], defaultSpeed: 1.5 },
      calls: [['adjustHistoricalWatchTime', [1.5, { [channelId]: 2 }]]],
      broadcasts: [{ event: 'adjustHistoricalWatchTime', data: { records: [], defaultSpeed: 1.5 } }],
    }],
    deleteAll: [{
      name: 'sends when the statistics were cleared',
      args: [1234],
      calls: [['deleteAll', []]],
      broadcasts: [{ event: GENERAL.DELETE_ALL, data: 1234 }],
      reply: null,
    }],
  },

  profiles: {
    updateDetails: [{
      name: 'sends saved details',
      args: ['profile', { name: 'Name' }],
      result: { numAffected: 1 },
      calls: [['updateDetails', ['profile', { name: 'Name' }]]],
      broadcasts: [{ event: 'updateDetails', data: { profileId: 'profile', details: { name: 'Name' } } }],
      reply: null,
    }, {
      name: 'sends nothing for a missing profile',
      args: ['gone', { name: 'Name' }],
      result: { numAffected: 0 },
      reply: null,
    }],
    updateChannelSettings: [{
      name: 'sends the channel with the profiles it changed',
      args: [{ id: channelId }, ['a', 'b']],
      result: ['a'],
      broadcasts: [{ event: 'updateChannelSettings', data: { channel: { id: channelId }, profileIds: ['a'] } }],
      reply: ['a'],
    }, {
      name: 'sends nothing when no profile changed',
      args: [{ id: channelId }, ['a']],
      result: [],
      reply: [],
    }],
    batchUpdateChannelSettings: [{
      name: 'sends the updates with the profiles they changed',
      args: [[{ channelId, settings: { dailyVideoLimit: undefined }, updatedAt: 1 }], ['a']],
      result: ['a'],
      broadcasts: [{ event: 'updateChannelSettings', data: { updates: [{ channelId, settings: { dailyVideoLimit: undefined }, updatedAt: 1 }], profileIds: ['a'] } }],
      reply: ['a'],
    }, {
      name: 'sends nothing when no profile changed',
      args: [[], ['a']],
      result: [],
      reply: [],
    }],
    updateSubscriptionDetails: [{
      name: 'sends the channels with the profiles they changed',
      args: [[{ id: channelId, name: 'New' }]],
      result: { profileIds: ['a'], updated: 1 },
      broadcasts: [{ event: 'updateSubscriptionDetails', data: { channels: [{ id: channelId, name: 'New' }], profileIds: ['a'] } }],
      reply: { profileIds: ['a'], updated: 1 },
    }, {
      name: 'sends nothing when no profile changed',
      args: [[]],
      result: { profileIds: [] },
    }],
    ...Object.fromEntries([
      ['saveFromSyncIfUnchanged', [{ _id: 'a' }, null]],
      ['updateSubscriptionsIfUnchanged', ['a', [], []]],
      ['updatePlaylistBookmarks', ['a', []]],
    ].map(([method, args]) => [method, [{
      name: 'sends the saved profile',
      args,
      result: { _id: 'a', saved: true },
      calls: [[method, args]],
      broadcasts: [upsert({ _id: 'a', saved: true })],
      reply: { _id: 'a', saved: true },
    }, {
      name: 'sends nothing when the profile changed meanwhile',
      args,
      result: null,
      reply: null,
    }]])),
    ...Object.fromEntries(['mergeBackup', 'mergeImported'].map(method => [method, [{
      name: 'sends the merged profile',
      args: [{ _id: 'a' }],
      result: { _id: 'a', merged: true },
      broadcasts: [upsert({ _id: 'a', merged: true })],
      reply: { _id: 'a', merged: true },
    }]])),
  },

  playlists: {
    upsertIfUnchanged: [{
      name: 'sends the saved playlist',
      args: [{ _id: 'p', videos: [] }, { _id: 'p' }],
      result: true,
      broadcasts: [upsert({ _id: 'p', videos: [] })],
      reply: true,
    }, {
      name: 'sends nothing when the playlist changed meanwhile',
      args: [{ _id: 'p' }, { _id: 'p' }],
      result: false,
      reply: false,
    }],
    findSourceRead: [{
      name: 'reads without telling other windows',
      args: ['p'],
      result: { playlistId: 'source', videoIds: ['a'], videoCount: 1, readAt: 1 },
      calls: [['findSourceRead', ['p']]],
      reply: { playlistId: 'source', videoIds: ['a'], videoCount: 1, readAt: 1 },
    }],
    updateSortOrder: [{
      name: 'sends the saved order',
      args: ['p', 'newest'],
      result: true,
      calls: [['updateSortOrder', ['p', 'newest']]],
      broadcasts: [upsert({ _id: 'p', sortOrder: 'newest' })],
    }, {
      name: 'sends nothing for a missing playlist',
      args: ['gone', 'newest'],
      result: false,
    }],
    repairMetadata: [{
      name: 'sends each repair as it is saved',
      args: [{ playlistIds: ['p'], metadata: {} }],
      store: {
        repairMetadata: async (_payload, onUpdate) => {
          onUpdate({ _id: 'p', videos: [1] })
          onUpdate({ _id: 'q', videos: [2] })
          return { repaired: 2 }
        },
      },
      broadcasts: [{ event: 'repairMetadata', data: { _id: 'p', videos: [1] } }, { event: 'repairMetadata', data: { _id: 'q', videos: [2] } }],
      reply: { repaired: 2 },
    }],
    update: [{
      name: 'sends the saved playlist',
      args: [{ _id: 'p', title: 'New' }],
      result: true,
      broadcasts: [upsert({ _id: 'p', title: 'New' })],
      reply: true,
    }, {
      name: 'sends nothing when nothing was saved',
      args: [{ _id: 'p' }],
      result: false,
      reply: false,
    }],
    reorderVideos: [{
      name: 'sends the reordered videos',
      args: ['p', 10, ['b', 'a']],
      result: [{ playlistItemId: 'b' }, { playlistItemId: 'a' }],
      calls: [['reorderVideos', ['p', 10, ['b', 'a']]]],
      broadcasts: [upsert({ _id: 'p', lastUpdatedAt: 10, videos: [{ playlistItemId: 'b' }, { playlistItemId: 'a' }] })],
    }, {
      name: 'sends nothing when the playlist changed meanwhile',
      args: ['p', 10, ['b', 'a']],
      result: null,
      reply: null,
    }],
    mergeBackup: [{
      name: 'sends the merged playlist and replies with its text',
      args: [{ _id: 'p', videos: [] }],
      result: { _id: 'p', videos: [{ videoId: 'v' }] },
      broadcasts: [upsert({ _id: 'p', videos: [{ videoId: 'v' }] })],
      reply: '{"_id":"p","videos":[{"videoId":"v"}]}',
    }],
  },

  searchHistory: {
    mergeImported: [{
      name: 'sends the merged searches',
      args: [[{ _id: 'query' }]],
      result: [{ _id: 'query' }, { _id: 'older' }],
      broadcasts: [overwrite([{ _id: 'query' }, { _id: 'older' }])],
    }],
    mergeSynced: [
      ...[
        null,
        { entries: [], removals: [{ key: 1, at: 1 }], clearedAt: 0, cutoff: null },
        { entries: [], removals: [], clearedAt: Infinity, cutoff: null },
        { entries: [], removals: [], clearedAt: 0, cutoff: now + 60_000 },
      ].map((merge, index) => ({
        name: `refuses invalid merge ${index}`,
        args: [merge],
        rejects: /^invalid (synced search history|search history cutoff)$/,
      })),
      {
        name: 'sends the merged searches',
        args: [{ entries: [{ query: 'new', lastUpdatedAt: 2 }], removals: [{ key: 'old', at: 1 }], clearedAt: 0, cutoff: null }],
        result: [{ _id: 'new', lastUpdatedAt: 2 }],
        broadcasts: [overwrite([{ _id: 'new', lastUpdatedAt: 2 }])],
      },
      { name: 'sends nothing when nothing changed', args: [{ entries: [], removals: [], clearedAt: 0, cutoff: null }], result: null, reply: null },
    ],
    deleteOlderThan: [
      ...[-1, now + 60_000, null].map(cutoff => ({
        name: `refuses the cutoff ${String(cutoff)}`,
        args: [cutoff],
        rejects: /^invalid search history cutoff$/,
      })),
      {
        name: 'sends the remaining searches',
        args: [1000],
        result: [{ _id: 'new' }],
        calls: [['deleteOlderThan', [1000]]],
        broadcasts: [overwrite([{ _id: 'new' }])],
      },
      { name: 'sends nothing when nothing was deleted', args: [1000], result: null, reply: null },
    ],
  },

  subscriptionCache: {
    markEntriesAsSeen: [{
      name: 'sends the seen entries',
      args: [channelId, 'videos', [{ videoId: 'v' }]],
      calls: [['markEntriesAsSeen', [channelId, 'videos', [{ videoId: 'v' }]]]],
      broadcasts: [{ event: 'markEntriesAsSeen', data: { channelId, tab: 'videos', entries: [{ videoId: 'v' }] } }],
      reply: null,
    }],
    markEntriesAsSeenMany: [{
      name: 'sends the seen entries of every channel',
      args: [[{ channelId, tab: 'videos', entries: [] }]],
      broadcasts: [{ event: 'markEntriesAsSeenMany', data: [{ channelId, tab: 'videos', entries: [] }] }],
      reply: null,
    }],
    updateFeeds: [{
      name: 'sends and records only the feeds it saved',
      args: [[{ channelId, field: 'videos', entries: [] }, { channelId: otherChannelId, field: 'shorts', entries: [] }]],
      store: {
        updateFeeds: async (_updates, onReplaced) => {
          onReplaced({ channelId, removed: ['old'], stored: [{ videoId: 'new' }, { videoId: 'old' }] })
          return [true, false]
        },
      },
      context: { recordSubscriptionFeedTitles: () => {}, observeSubscriptionFeedReplacements: () => {} },
      calls: [
        ['updateFeeds', [[{ channelId, field: 'videos', entries: [] }, { channelId: otherChannelId, field: 'shorts', entries: [] }]]],
        ['recordSubscriptionFeedTitles', [[{ channelId, field: 'videos', entries: [] }]]],
        ['observeSubscriptionFeedReplacements', [[{ channelId, removed: ['old'], stored: [{ videoId: 'new' }, { videoId: 'old' }] }]]],
      ],
      // The other windows receive the entries the datastore stored
      broadcasts: [{ event: 'updateFeeds', data: [{ channelId, field: 'videos', entries: [{ videoId: 'new' }, { videoId: 'old' }], stored: true }] }],
      reply: [true, false],
    }, {
      name: 'sends nothing when every stored feed was newer',
      args: [[{ channelId, field: 'videos', entries: [] }]],
      store: { updateFeeds: async () => [false] },
      context: { recordSubscriptionFeedTitles: () => {}, observeSubscriptionFeedReplacements: () => {} },
      calls: [['updateFeeds', [[{ channelId, field: 'videos', entries: [] }]]], ['recordSubscriptionFeedTitles', [[]]], ['observeSubscriptionFeedReplacements', [[]]]],
      reply: [false],
    }],
  },

  commentPins: {
    find: [{
      name: 'sends the records as text',
      result: [{ _id: 'main:video:a' }],
      calls: [['find', []]],
      reply: '[{"_id":"main:video:a"}]',
    }],
    findOne: [
      { name: 'refuses a missing key', args: [''], rejects: /^invalid comment pins key$/ },
      { name: 'reads the pins of one video', args: ['main:video:a'], result: null, calls: [['findOne', ['main:video:a']]], reply: null },
    ],
    upsert: [
      { name: 'refuses pins without pins or time', args: [{ _id: 'main:video:a', commentIds: [] }], rejects: /^invalid comment pins$/ },
      {
        name: 'sends the saved pins',
        args: [{ _id: 'main:video:a', commentIds: ['c'], commentSnapshots: [], updatedAt: 1 }],
        result: { _id: 'main:video:a', commentIds: ['c'], commentSnapshots: [], updatedAt: 2 },
        broadcasts: [upsert([{ _id: 'main:video:a', commentIds: ['c'], commentSnapshots: [], updatedAt: 2 }])],
      },
    ],
    mergeImported: [
      { name: 'refuses pins that are no list', args: [{}], rejects: /^invalid comment pins$/ },
      {
        name: 'sends the changed pins',
        args: [[{ _id: 'main:video:a', commentIds: ['c'], commentSnapshots: [], updatedAt: 1 }]],
        result: [{ _id: 'main:video:a', commentIds: ['c'], commentSnapshots: [], updatedAt: 1 }],
        broadcasts: [upsert([{ _id: 'main:video:a', commentIds: ['c'], commentSnapshots: [], updatedAt: 1 }])],
      },
      { name: 'sends nothing when nothing changed', args: [[]], result: [], reply: [] },
    ],
    removeProfile: [
      { name: 'refuses a missing profile ID', args: [''], rejects: /^invalid profile ID$/ },
      { name: 'refuses other profiles that are no IDs', args: ['main', [1]], rejects: /^invalid profile ID$/ },
      {
        name: 'sends the unpinned records',
        args: ['main'],
        result: [{ _id: 'main:video:a', commentIds: [], commentSnapshots: [], updatedAt: 2 }],
        broadcasts: [upsert([{ _id: 'main:video:a', commentIds: [], commentSnapshots: [], updatedAt: 2 }])],
      },
      { name: 'sends nothing when the profile pinned nothing', args: ['main'], result: [], reply: [] },
    ],
    deleteAll: [{
      name: 'sends the deletion',
      calls: [['deleteAll', []]],
      broadcasts: [{ event: GENERAL.DELETE_ALL }],
      reply: null,
    }],
  },

  feedCache: {
    find: [{
      name: 'is a full read, which reads each document’s text',
      data: undefined,
      store: { _findSerialized: async () => ['{"_id":"a"}'] },
      reply: ['{"_id":"a"}'],
    }],
    write: [{
      name: 'refuses changes that are no feed cache change',
      args: [{ docs: 'nope' }],
      rejects: /^invalid feed cache change$/,
    }, {
      name: 'sends the change',
      args: [{ docs: [{ _id: 'rss:a' }], removed: ['platform:b'] }],
      calls: [['write', [{ docs: [{ _id: 'rss:a' }], removed: ['platform:b'] }]]],
      broadcasts: [upsert({ docs: [{ _id: 'rss:a' }], removed: ['platform:b'] })],
      reply: null,
    }],
    deleteAll: [{
      name: 'sends the deletion',
      calls: [['deleteAll', []]],
      broadcasts: [{ event: GENERAL.DELETE_ALL }],
      reply: null,
    }],
  },

  accountRatings: {
    find: [{ name: 'is a full read', data: undefined, result: [], reply: [] }],
    save: [{
      name: 'refuses a rating whose ID names another item',
      args: [{ ...accountRating, _id: 'sign-in\n\ncomment\nother' }],
      rejects: /^invalid account rating$/,
    }, {
      name: 'sends the rating and the older ones it dropped',
      args: [accountRating],
      result: ['sign-in\n\nold'],
      calls: [['save', [accountRating]]],
      broadcasts: [upsert({ rating: accountRating, removed: ['sign-in\n\nold'] })],
      reply: ['sign-in\n\nold'],
    }],
    delete: [{
      name: 'refuses IDs that are no list',
      args: [accountRating._id],
      rejects: /^invalid account rating IDs$/,
    }, {
      name: 'sends the deletion',
      args: [[accountRating._id]],
      calls: [['delete', [[accountRating._id]]]],
      broadcasts: [{ event: GENERAL.DELETE_MULTIPLE, data: [accountRating._id] }],
      reply: null,
    }],
    deleteSignIn: [{
      name: 'refuses a missing sign-in',
      args: [],
      rejects: /^invalid sign-in ID$/,
    }, {
      name: 'sends the sign-in whose ratings it deleted',
      args: ['sign-in'],
      calls: [['deleteSignIn', ['sign-in']]],
      broadcasts: [{ event: GENERAL.DELETE_ALL, data: 'sign-in' }],
      reply: null,
    }],
  },

  channelIndex: {
    saveChannel: [{ name: 'refuses details without a channel', args: [{}], rejects: /^invalid channel index channel$/ }],
    saveTab: [{ name: 'refuses a tab without items', args: [{ channelId, tab: 'videos' }], rejects: /^invalid channel index tab$/ }],
    savePlaylist: [{ name: 'refuses a playlist without videos', args: [{ playlistId: 'PL' }], rejects: /^invalid channel index playlist$/ }],
    setCrawled: [
      { name: 'refuses a missing outcome', args: [channelId, false], rejects: /^invalid channel index channel$/ },
      { name: 'saves the outcome', args: [channelId, false, true], result: 1, calls: [['setCrawled', [channelId, false, true]]], reply: 1 },
    ],
    getChannel: [
      { name: 'refuses an ID that is no string', args: [5], rejects: /^invalid channel ID$/ },
      { name: 'replies with the channel as text', args: [channelId], result: { channelId }, reply: JSON.stringify({ channelId }) },
    ],
    getChannels: [{ name: 'refuses IDs that are no list', args: [channelId], rejects: /^invalid channel IDs$/ }],
    getPlaylistCounts: [{ name: 'refuses IDs that are no list', args: ['PL'], rejects: /^invalid playlist IDs$/ }],
    findVideos: [
      { name: 'refuses IDs that are no list', args: [{}], rejects: /^invalid channel IDs$/ },
      { name: 'replies with the videos as text', args: [[channelId]], result: [{ videoId: 'a' }], calls: [['findVideos', [[channelId]]]], reply: '[{"videoId":"a"}]' },
    ],
    getStats: [{ name: 'sends nothing', result: { channels: 1 }, reply: { channels: 1 } }],
    deleteAll: [{ name: 'sends nothing', result: 3, reply: 3 }],
  },
}

/**
 * Runs a recorded case through the main process's dispatcher.
 * @param {import('../../src/datastores/opentubex/protocol.js').DatastoreApi} api
 * @param {string} method
 * @param {RecordedCase} recordedCase
 * @param {{ calls: unknown[][], broadcasts: object[], seenMarks: unknown[][] }} [log] what the request did
 */
async function dispatch(api, method, recordedCase, log = { calls: [], broadcasts: [], seenMarks: [] }) {
  const { calls, broadcasts, seenMarks } = log
  const record = (name, implementation = () => recordedCase.result) => (...args) => {
    calls.push([name, structuredClone(args.filter(arg => typeof arg !== 'function'))])
    return implementation(...args)
  }
  const store = new Proxy({}, { get: (_, name) => record(name, recordedCase.store?.[name]) })
  const context = Object.fromEntries(Object.entries(recordedCase.context ?? {}).map(([name, implementation]) => (
    [name, name === 'canRendererWriteSetting' || name === 'getPlayingVideoIds' ? implementation : record(name, implementation)]
  )))
  const reply = await dispatchDatastoreAction(api, api.methods[method].action ?? method, 'data' in recordedCase ? recordedCase.data : recordedCase.args, {
    store,
    scope: recordedCase.scope ?? null,
    broadcast: message => broadcasts.push(structuredClone(message)),
    syncSeenMarkChanges: (...args) => seenMarks.push(args),
    onSettingDeleted: record('onSettingDeleted'),
    ...context,
  })
  return { reply, calls, broadcasts, seenMarks }
}

const apis = Object.entries(datastoreApi).filter(([, api]) => typeof api === 'object' && 'methods' in api)

test('every OpenTubeX datastore method has recorded broadcasts', () => {
  assert.deepEqual(apis.map(([key]) => key).sort(), Object.keys(recorded).sort())
  for (const [key, api] of apis) {
    assert.deepEqual(Object.keys(api.methods).sort(), Object.keys(recorded[key]).sort(), `${key} methods`)
  }
})

for (const [key, api] of apis) {
  for (const [method, cases] of Object.entries(recorded[key] ?? {})) {
    for (const recordedCase of cases) {
      test(`${key}.${method} ${recordedCase.name}`, async () => {
        if (recordedCase.rejects) {
          const log = { calls: [], broadcasts: [], seenMarks: [] }
          await assert.rejects(dispatch(api, method, recordedCase, log), error => (
            error instanceof TypeError && recordedCase.rejects.test(error.message)
          ))
          assert.deepEqual(log, { calls: [], broadcasts: [], seenMarks: [] }, 'nothing runs')
          return
        }
        const { reply, calls, broadcasts, seenMarks } = await dispatch(api, method, recordedCase)
        assert.deepEqual(broadcasts, recordedCase.broadcasts ?? [], 'broadcasts')
        assert.deepEqual(seenMarks, recordedCase.seenMarks ?? [], 'seen marks')
        if (recordedCase.calls) assert.deepEqual(calls, recordedCase.calls, 'base handler calls')
        if ('reply' in recordedCase) assert.deepEqual(reply, recordedCase.reply, 'reply')
      })
    }
  }
}

test('the proxy sends each call so that the main process runs it with the same arguments', async () => {
  for (const [key, api] of apis) {
    for (const [method, cases] of Object.entries(recorded[key])) {
      const entry = api.methods[method]
      if (entry.internal || entry.send || entry.run) continue
      for (const recordedCase of cases.filter(({ rejects }) => !rejects)) {
        const calls = []
        const proxy = installDatastoreProxy({}, api, async (action, data, { inWorker }) => {
          // The copy across IPC, as text when serialized in a worker
          const sent = inWorker ? JSON.parse(JSON.stringify(data)) : structuredClone(data)
          const reply = await dispatchDatastoreAction(api, action, sent, {
            store: new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, args]); return recordedCase.result } }),
            scope: null,
            broadcast: () => {},
          })
          return structuredClone(reply)
        })
        const result = await proxy[method](...(recordedCase.args ?? []))
        assert.deepEqual(calls, [[method, recordedCase.args ?? []]], `${key}.${method}`)
        const reply = 'reply' in recordedCase ? recordedCase.reply : recordedCase.result
        assert.deepEqual(result, entry.parse ? entry.parse(reply) : reply, `${key}.${method} result`)
      }
    }
  }
})

test('other windows apply every OpenTubeX event the tables send', () => {
  for (const [key, api] of apis) {
    for (const [method, cases] of Object.entries(recorded[key])) {
      for (const { broadcasts = [] } of cases) {
        // Upstream's listeners apply upstream's events.
        for (const message of broadcasts.filter(({ event }) => typeof event === 'string')) {
          const commits = []
          const applied = applySyncEvent(api, message.event, message.data, (type, payload) => commits.push([type, payload]))
          assert.ok(applied && commits.length > 0, `${key}.${method} sends ${message.event}, which no window applies`)
        }
      }
    }
  }
})

test('seen-mark changes apply to the marks the window shows', () => {
  const commits = []
  assert.equal(applySyncEvent(datastoreApi.settings, SEEN_MARKS_SYNC_EVENT, { _id: 'rssFeedSeenItems', changes: { a: 1 } }, (...args) => commits.push(args)), true)
  assert.equal(applySyncEvent(datastoreApi.settings, SEEN_MARKS_SYNC_EVENT, { _id: seenMarksSettingId('subscriptionSeenVideos', 'other'), changes: {} }, (...args) => commits.push(args)), true)
  assert.deepEqual(commits, [['applySeenMarkChanges', { setting: 'rssFeedSeenItems', changes: { a: 1 } }]])
})

test('typed errors survive IPC and unknown actions are refused', async () => {
  const rebuild = error => {
    try {
      throwDatastoreError(structuredClone(serializeDatastoreError(error)))
    } catch (rebuilt) {
      return rebuilt
    }
  }
  const typeError = rebuild(new TypeError('invalid history cutoff'))
  assert.ok(typeError instanceof TypeError)
  assert.equal(typeError.message, 'invalid history cutoff')
  const coded = rebuild(Object.assign(new Error('Unable to open storage'), { name: 'StorageError', code: 'storage-unavailable' }))
  assert.deepEqual([coded.constructor, coded.name, coded.message, coded.code], [Error, 'StorageError', 'Unable to open storage', 'storage-unavailable'])
  const literal = rebuild('invalid settings db action')
  assert.deepEqual([literal.constructor, literal.message], [Error, 'invalid settings db action'])
  const original = new RangeError('kept')
  assert.throws(() => throwDatastoreError(original), error => error === original)

  const context = { store: {}, scope: null, broadcast: () => assert.fail('nothing to send') }
  await assert.rejects(dispatchDatastoreAction(datastoreApi.history, 'constructor', [], context), /^TypeError: invalid history db action$/)
  await assert.rejects(dispatchDatastoreAction(datastoreApi.history, DBActions.GENERAL.FIND, undefined, context), /^TypeError: invalid history db action$/)
  await assert.rejects(dispatchDatastoreAction(datastoreApi.playlists, 'reorderVideos', { _id: 'p' }, context), /^TypeError: invalid playlist db arguments$/)
})
