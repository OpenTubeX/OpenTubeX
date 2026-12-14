import assert from 'node:assert/strict'
import test from 'node:test'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const id = 'abcdefghijk'
const video = { videoId: id, title: 'Shared video', author: 'Channel', authorId: 'UC-channel', lengthSeconds: 120, published: 100, type: 'video' }
const calls = []
let playlists = []
let settings = {}
let loadMetadata = async () => video
const episode = { videoId: 'https://podcast.example.test/episodes/1.mp3', title: 'Episode 1', author: 'Example podcast', authorId: '', lengthSeconds: 600, published: 100, type: 'video' }
let loadMediaEntry = async () => episode
let download = async () => ({ result: { id: 1 }, options: {} })
let nativeDownloads = []
let profiles = []

const store = {
  get getters() {
    return {
      getSharePlaylistId: settings.sharePlaylistId ?? 'watchLater',
      getPlaylist: playlistId => playlists.find(playlist => playlist._id === playlistId),
      getAllPlaylists: playlists,
      getProfileList: profiles,
      getEnableDownloads: true,
      getYtDlpDownloads: {},
      getYtDlpSelectedTemplate: settings.template ?? 'video:best',
      getYtDlpDownloadTemplates: '[]',
      getYtDlpDownloadCustomArgs: '',
    }
  },
  commit: (mutation, payload) => calls.push([mutation, payload]),
  dispatch: async (action, payload) => {
    if (action === 'getYoutubeUrlInfo') {
      const match = /youtu\.be\/([\w-]{11})/.exec(payload)
      return match ? { urlType: 'video', videoId: match[1] } : { urlType: 'channel' }
    }
    calls.push([action, payload])
    return true
  },
}

const [{ runShareAction, shareActionScope }] = await importWithStubs([sourceUrl('src/renderer/helpers/shareActions.js')], {
  [sourceUrl('src/renderer/store/index.js')]: { default: store },
  [sourceUrl('src/renderer/i18n/index.js')]: {
    default: { global: { t: (key, values) => values ? `${key} ${JSON.stringify(values)}` : key, locale: { value: 'en-US' } } },
  },
  [sourceUrl('src/renderer/helpers/videoMetadata.js')]: { loadVideoMetadata: (...args) => loadMetadata(...args) },
  [sourceUrl('src/renderer/helpers/templateDownloads.js')]: {
    downloadWithTemplate: (...args) => {
      calls.push(['download', ...args])
      return download()
    },
    findActiveDownload: (downloads, target) => Object.values(downloads)
      .find(entry => entry.videoId === target.videoId && entry.status === 'downloading'),
    claimDownloadStart: () => () => {},
  },
  [sourceUrl('src/renderer/helpers/ytDlpCapabilities.js')]: { supportsYtDlp: true },
  // As in the hidden renderer, whose store has no downloads
  [sourceUrl('src/renderer/helpers/androidBackgroundSync.js')]: { isAndroidBackgroundRenderer: true },
  [sourceUrl('src/renderer/helpers/ytDlp.js')]: { ytDlp: { ytDlpListDownloads: async () => nativeDownloads } },
  [sourceUrl('src/renderer/helpers/sharedMediaEntry.js')]: { loadSharedMediaEntry: (...args) => loadMediaEntry(...args) },
})

const signal = new AbortController().signal
const shared = `Shared video\nhttps://youtu.be/${id}?si=tracking`
const favorites = { _id: 'favorites', playlistName: 'Favorites', videos: [] }
const watchLater = { _id: 'watchLater', playlistName: 'Watch Later', videos: [] }
const custom = { _id: 'custom', playlistName: 'Custom', videos: [] }

test('shared videos are saved to Favorites and to the chosen playlist', async () => {
  playlists = [favorites, watchLater, custom]
  settings = { sharePlaylistId: 'custom' }
  calls.length = 0
  assert.equal((await runShareAction('favorites', shared, signal)).ok, true)
  const result = await runShareAction('playlist', shared, signal)
  assert.deepEqual(calls.map(([action, payload]) => [action, payload._id, payload.videoData.videoId]), [
    ['addVideo', 'favorites', id],
    ['addVideo', 'custom', id],
  ])
  assert.equal(calls[1][1].videoData.title, 'Shared video')
  assert.equal(result.message, 'Video.Video has been saved to {playlistName} {"playlistName":"Custom"}')
})

test('the playlist entry falls back to Watch Later, or another playlist, when its playlist is gone', async () => {
  settings = { sharePlaylistId: 'deleted' }
  playlists = [favorites, watchLater, custom]
  calls.length = 0
  await runShareAction('playlist', shared, signal)
  playlists = [favorites, custom]
  await runShareAction('playlist', shared, signal)
  assert.deepEqual(calls.map(([, payload]) => payload._id), ['watchLater', 'custom'])
  // Favorites has its own entry.
  playlists = [favorites]
  calls.length = 0
  assert.deepEqual(await runShareAction('playlist', shared, signal), { ok: false, message: 'Share.Playlist Not Found' })
  assert.deepEqual(calls, [])
})

test('shared links without a video and unavailable videos save nothing', async () => {
  playlists = [favorites, watchLater]
  calls.length = 0
  for (const text of ['Just a title', 'https://www.youtube.com/@channel', 'https://youtu.be/short']) {
    assert.deepEqual(await runShareAction('favorites', text, signal), { ok: false, message: 'Share.No Media Link' })
  }
  assert.deepEqual(await runShareAction('download', 'Just a title', signal), { ok: false, message: 'Share.No YouTube Video' })
  const error = console.error
  console.error = () => {}
  loadMetadata = async () => { throw new Error('Unavailable') }
  try {
    assert.deepEqual(await runShareAction('queue', shared, signal), { ok: false, message: 'Share.Video Information Failed' })
  } finally {
    console.error = error
    loadMetadata = async () => video
  }
  assert.deepEqual(calls, [])
})

test('shared podcast episodes are saved and queued, but not in playlists synced with YouTube', async () => {
  const synced = { _id: 'synced', playlistName: 'Synced', youTube: { playlistId: 'WL', accountKey: 'key' }, videos: [] }
  playlists = [favorites, watchLater, synced]
  settings = { sharePlaylistId: 'synced' }
  calls.length = 0
  const text = `Listen to this\n${episode.videoId}`
  assert.equal((await runShareAction('favorites', text, signal)).ok, true)
  assert.equal((await runShareAction('queue', text, signal)).ok, true)
  assert.deepEqual(await runShareAction('playlist', text, signal), {
    ok: false,
    message: 'User Playlists.Only YouTube Videos Can Be Saved In {playlistName} {"playlistName":"Synced"}',
  })
  assert.deepEqual(calls, [
    ['addVideo', { _id: 'favorites', videoData: episode }],
    ['addVideoToWatchQueue', { video: { ...episode, route: { path: '/external-media', query: { url: episode.videoId } } } }],
  ])
  // An action interrupted while the entry loads stays queued.
  calls.length = 0
  await assert.rejects(runShareAction('favorites', text, AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(calls, [])
  // Live streams play from their channel's address, so nothing saves them.
  loadMediaEntry = async () => null
  try {
    assert.deepEqual(await runShareAction('favorites', text, signal), { ok: false, message: 'Share.No Media Link' })
  } finally {
    loadMediaEntry = async () => episode
  }
  settings = {}
})

test('shared videos are queued and downloaded with the last used template without asking', async () => {
  settings = { template: 'audio:best' }
  calls.length = 0
  assert.deepEqual(await runShareAction('queue', shared, signal), { ok: true, message: 'Video.Added to Queue' })
  assert.deepEqual(calls[0], ['addVideoToWatchQueue', { video }])
  // The user switched profiles while the video loaded, so it stays queued for theirs.
  calls.length = 0
  for (const action of ['queue', 'favorites', 'playlist']) {
    await assert.rejects(runShareAction(action, shared, signal, () => false), { name: 'AbortError' })
  }
  assert.deepEqual(calls, [])
  calls.length = 0
  assert.equal((await runShareAction('download', shared, signal)).ok, true)
  const [, template, target, , options] = calls[0]
  assert.equal(template, 'audio:best')
  assert.equal(target.videoId, id)
  assert.deepEqual(options, { remember: false, askNotificationPermission: false })
  // The share menu cannot show the folder picker.
  download = async () => ({ result: { error: 'download-folder-required' }, options: {} })
  assert.deepEqual(await runShareAction('download', shared, signal), { ok: false, message: 'Downloads.Folder Required' })
  download = async () => ({ result: { id: 1 }, options: {} })
  // A download an earlier share started, which only the native queue knows
  nativeDownloads = [{ id: 7, videoId: id, status: 'downloading' }]
  calls.length = 0
  assert.equal((await runShareAction('download', shared, signal)).message, 'Downloads.Already Downloading {"title":"Shared video"}')
  assert.deepEqual(calls, [])
  nativeDownloads = []
})

test('queued actions run in the data of the profile they were shared to, or in the shared data once it is gone', () => {
  profiles = [{ _id: 'allChannels' }, { _id: 'separate', separate: true }, { _id: 'joined', separate: false }]
  assert.equal(shareActionScope('separate'), 'separate')
  for (const scope of ['joined', 'deleted', null, undefined]) assert.equal(shareActionScope(scope), null)
})

test('the share queue completes every action, also failed ones, and runs actions queued meanwhile', async () => {
  const queue = [
    { id: 'a', action: 'favorites', text: shared },
    // Waits until the app shows the profile it was shared to.
    { id: 'other', action: 'favorites', text: shared, scope: 'other' },
    { id: 'b', action: 'queue', text: shared },
  ]
  const completed = []
  const plugin = {
    pendingActions: async () => ({ actions: queue.slice() }),
    completeAction: async ({ id, message }) => {
      completed.push([id, message])
      queue.splice(queue.findIndex(entry => entry.id === id), 1)
    },
  }
  const { IS_CAPACITOR, IS_IOS } = process.env
  process.env.IS_CAPACITOR = 'true'
  delete process.env.IS_IOS
  let queueModule
  try {
    [queueModule] = await importWithStubs([sourceUrl('src/renderer/helpers/shareActionQueue.js')], {
      '@capacitor/core': { registerPlugin: () => plugin },
    })
  } finally {
    if (IS_CAPACITOR === undefined) delete process.env.IS_CAPACITOR
    else process.env.IS_CAPACITOR = IS_CAPACITOR
    if (IS_IOS !== undefined) process.env.IS_IOS = IS_IOS
  }
  const error = console.error
  console.error = () => {}
  try {
    let second
    await queueModule.drainShareActions(async entry => {
      if (entry.id === 'a') {
        // The share menu queues another action while the first one runs.
        queue.push({ id: 'c', action: 'download', text: shared })
        second = queueModule.drainShareActions(async () => 'unused')
        return 'saved'
      }
      if (entry.id === 'b') throw new Error('Offline')
      return 'downloaded'
    }, entry => entry.scope !== 'other')
    await second
  } finally {
    console.error = error
  }
  assert.deepEqual(completed, [['a', 'saved'], ['b', undefined], ['c', 'downloaded']])
  assert.deepEqual(queue.map(entry => entry.id), ['other'])
  // An action the closing app interrupted stays queued for the next renderer.
  await queueModule.drainShareActions(async () => { throw new DOMException('Closing', 'AbortError') })
  assert.deepEqual(queue.map(entry => entry.id), ['other'])
  assert.equal(completed.length, 3)
  // Switching profiles while an action runs leaves the next one of the old profile queued.
  queue.splice(0, queue.length, { id: 'first', action: 'favorites', text: shared, scope: 'p1' }, { id: 'second', action: 'queue', text: shared, scope: 'p1' })
  let active = 'p1'
  await queueModule.drainShareActions(async () => {
    active = 'p2'
    return 'saved'
  }, entry => entry.scope === active)
  assert.deepEqual(queue.map(entry => entry.id), ['second'])
  // An action the switch interrupted stays queued, and the drain the switch
  // started runs the new profile's actions.
  queue.splice(0, queue.length, { id: 'old', action: 'queue', text: shared, scope: 'p2' }, { id: 'new', action: 'queue', text: shared, scope: 'p3' })
  completed.length = 0
  await queueModule.drainShareActions(async entry => {
    if (entry.id === 'new') return 'queued'
    active = 'p3'
    queueModule.drainShareActions(async () => 'unused')
    throw new DOMException('The profile changed', 'AbortError')
  }, entry => entry.scope === active)
  assert.deepEqual(completed, [['new', 'queued']])
  assert.deepEqual(queue.map(entry => entry.id), ['old'])
})
