import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const { Capacitor } = globalThis
const { nativePromise } = Capacitor
/** What the plugin removes from its list. @type {(ids: number[]) => void} */
let clear = () => {}
/** Which downloads the plugin deletes with their files. @type {(ids: number[]) => number[]} */
let remove = ids => ids
/** Answers a request to download. @type {(payload: any) => object} */
let download = () => ({})
/** What yt-dlp prints for a video. @type {object} */
let extracted = {}
/** What yt-dlp prints when it fails. @type {string | null} */
let extractionError = null
/** Its warnings when it succeeds. */
let warnings = ''
Capacitor.PluginHeaders.push({ name: 'YtDlp', methods: ['clear', 'remove', 'list', 'info', 'configure', 'download', 'extract'].map(name => ({ name, rtype: 'promise' })) })
Capacitor.PluginHeaders.push({ name: 'LocalNotifications', methods: [{ name: 'checkPermissions', rtype: 'promise' }] })
Capacitor.nativePromise = async (plugin, method, options) => {
  if (plugin === 'LocalNotifications') return { display: 'granted' }
  if (plugin !== 'YtDlp') return nativePromise(plugin, method, options)
  if (method === 'clear') clear(options.ids)
  if (method === 'remove') return { ids: remove(options.ids) }
  if (method === 'download') return download(options.payload)
  if (method === 'extract' && extractionError !== null) throw new Error(extractionError)
  if (method === 'extract') return { stdout: JSON.stringify(extracted), stderr: warnings }
  return { ok: true, downloads: [], ytDlp: { version: '2026.12.12' } }
}

const { default: store } = await import('../../src/renderer/store/index.js')
const { downloadsApi, downloadSlices } = await import('../../src/nativeCore/api/downloads.js')
const { playlistSlices } = await import('../../src/nativeCore/api/playlists.js')
const { menuApi } = await import('../../src/nativeCore/actions/menus.js')
const { resolveRoute } = await import('../../src/nativeCore/watch/router.js')
const { takeQueuedPlayback } = await import('../../src/renderer/helpers/queuedPlayback.js')
const core = await connectNativeCore({ ...downloadsApi, ...menuApi })

test('a template never replaces another one with the name it is saved under', async () => {
  const saved = JSON.stringify([{ name: 'Mine', options: { mode: 'audio' } }])
  await store.dispatch('updateYtDlpDownloadTemplates', saved)
  await store.dispatch('updateYtDlpSelectedTemplate', 'video:best')
  const input = { page: 'prompt', videoId: '', externalUrl: 'https://media.example/video', title: 'Video' }
  downloadSlices['downloads.prompt'].open(input)
  await core.call('downloads.prompt.set', { ...input, option: 'embedMetadata', value: true })
  assert.equal(await core.call('downloads.prompt.saveTemplate', { ...input, name: 'Mine' }), false)
  assert.equal(store.getters.getYtDlpDownloadTemplates, saved)
  assert.equal(await core.call('downloads.prompt.saveTemplate', { ...input, name: 'Other' }), true)
  assert.deepEqual(JSON.parse(store.getters.getYtDlpDownloadTemplates).map(({ name }) => name), ['Mine', 'Other'])
})

test('the list keeps a download that was retried while it was cleared', async () => {
  for (const id of [1, 2]) store.commit('upsertYtDlpDownload', { id, title: `Download ${id}`, status: 'failed', files: [] })
  // The plugin tells which ones it removed. The other one runs again.
  clear = () => {
    store.commit('removeYtDlpDownload', 1)
    store.commit('upsertYtDlpDownload', { id: 2, title: 'Download 2', status: 'downloading', files: [] })
  }
  const input = { page: 'downloads' }
  downloadSlices['downloads.page'].open(input)
  await core.call('downloads.bulk', { ...input, action: 'clear' })
  await until(() => !store.getters.getYtDlpDownloads[1])
  assert.equal(store.getters.getYtDlpDownloads[2].status, 'downloading')
})

test('a template with a folder of its own needs no other one, and two taps start one download', async () => {
  await store.dispatch('updateEnableDownloads', true)
  const folder = 'content://com.android.externalstorage.documents/tree/primary%3AMovies'
  await store.dispatch('updateYtDlpDownloadTemplates', JSON.stringify([{ name: 'Movies', options: { mode: 'audio', folder } }]))
  await store.dispatch('updateYtDlpSelectedTemplate', 'template:Movies')
  const input = { page: 'folder', videoId: '', externalUrl: 'https://media.example/folder', title: 'Video' }
  const prompt = downloadSlices['downloads.prompt'].open(input)
  assert.deepEqual([prompt.read().folder.required, prompt.read().canStart], [false, true])
  const requests = []
  download = payload => {
    requests.push(payload.folder)
    return { error: 'download-folder-unavailable' }
  }
  await Promise.all([core.call('downloads.prompt.start', input), core.call('downloads.prompt.start', input)])
  assert.deepEqual(requests, [folder])
  assert.equal(prompt.read().canStart, true)
})

test('a time range that ends before it starts neither downloads nor becomes a template', async () => {
  const templates = store.getters.getYtDlpDownloadTemplates
  const input = { page: 'times', videoId: '', externalUrl: 'https://media.example/times', title: 'Video' }
  downloadSlices['downloads.prompt'].open(input)
  let requests = 0
  download = () => {
    requests++
    return { error: 'download-folder-unavailable' }
  }
  await core.call('downloads.prompt.set', { ...input, option: 'startTime', value: '2:00' })
  await core.call('downloads.prompt.set', { ...input, option: 'endTime', value: '1:00' })
  await core.call('downloads.prompt.start', input)
  assert.equal(await core.call('downloads.prompt.saveTemplate', { ...input, name: 'Backwards' }), false)
  assert.equal(requests, 0)
  assert.equal(store.getters.getYtDlpDownloadTemplates, templates)
  await core.call('downloads.prompt.set', { ...input, option: 'endTime', value: '3:00' })
  await core.call('downloads.prompt.start', input)
  assert.equal(requests, 1)
})

test('the prompt downloads the videos that it lists after the playlist changed', async () => {
  const video = id => ({ videoId: id, playlistItemId: id, title: id, author: 'Channel', lengthSeconds: 60, type: 'video' })
  await store.dispatch('grabAllProfiles', 'All Channels')
  await store.dispatch('grabAllPlaylists')
  await store.dispatch('addPlaylist', { _id: 'changing', playlistName: 'Changing', videos: ['playlistv01', 'playlistv02'].map(video) })
  playlistSlices['playlists.page'].open({ page: 'playlist', id: 'changing', own: true }).read()
  const input = { page: 'playlistPrompt', playlistPage: 'playlist', playlistId: '', playlistKey: 'changing', isPlaylist: true, videoIds: ['playlistv01', 'playlistv02'], videoCount: 2, title: 'Changing' }
  const prompt = downloadSlices['downloads.prompt'].open(input)
  await store.dispatch('removeVideos', { _id: 'changing', playlistItemIds: ['playlistv01'], videoIds: [] })
  assert.deepEqual([prompt.read().selection.count, prompt.read().selection.total], [1, 1])
  await store.dispatch('addVideos', { _id: 'changing', videos: ['playlistv03', 'playlistv04'].map(video) })
  let request
  download = payload => {
    request = payload
    return { error: 'download-folder-unavailable' }
  }
  await core.call('downloads.prompt.start', input)
  assert.deepEqual([request.videoIds, request.videoCount], [['playlistv02', 'playlistv03', 'playlistv04'], 3])
  // A video stays deselected when its position changes.
  await core.call('downloads.prompt.toggleVideos', { ...input, positions: [2] })
  await store.dispatch('removeVideos', { _id: 'changing', playlistItemIds: ['playlistv02'], videoIds: [] })
  await core.call('downloads.prompt.start', input)
  assert.deepEqual([request.videoIds, request.playlistIndexes], [['playlistv04'], [2]])
})

test('only the chosen chapters download, and another try leaves out those that started', async () => {
  await store.dispatch('updateEnableDownloads', true)
  await store.dispatch('updateYtDlpDownloadFolderPath', 'content://com.android.externalstorage.documents/tree/primary%3AMovies')
  extracted = {
    duration: 180,
    chapters: [0, 60, 120].map((start, index) => ({ start_time: start, end_time: start + 60, title: `Part ${index + 1}` })),
    formats: [{ format_id: '360p', protocol: 'https', url: 'https://media.example/360p.mp4', ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'mp4a.40.2', width: 640, height: 360 }],
  }
  // Opened from a card, which knows nothing about the formats and chapters.
  const input = { page: 'chapters', videoId: '', externalUrl: 'https://media.example/chapters', title: 'Video' }
  const prompt = downloadSlices['downloads.prompt'].open(input)
  await core.call('downloads.prompt.set', { ...input, option: 'mode', value: 'video' })
  await until(() => !prompt.read().loadingSizes)
  assert.equal(prompt.read().options.containers[0].detail, 'MP4')
  const set = (option, value) => core.call('downloads.prompt.set', { ...input, option, value })
  await set('splitChapters', true)
  await set('startTime', '90')
  await set('endTime', '80')
  assert.equal(prompt.read().canStart, false)
  await set('endTime', '')
  assert.deepEqual([prompt.read().chapters.count, prompt.read().chapters.total], [2, 2])
  const requests = []
  download = payload => {
    requests.push([payload.title, payload.startTime, payload.endTime, payload.chapter.number])
    return requests.length === 2 ? { error: 'download-folder-unavailable' } : { id: requests.length + 10 }
  }
  assert.equal(await core.call('downloads.prompt.start', input), false)
  assert.deepEqual(requests, [['Video - Part 2', '0:01:30', '0:02:00', 2], ['Video - Part 3', '0:02:00', '0:03:00', 3]])
  assert.equal(prompt.read().chapters.count, 1)
  await core.call('downloads.prompt.toggleChapters', { ...input, positions: 'none' })
  assert.equal(prompt.read().canStart, false)
})

test('the prompt tells why the formats are missing and loads them on another try', async () => {
  extractionError = 'WARNING: Retrying\nERROR: [generic] video-1: Unable to download webpage: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)\n'
  const input = { page: 'retry', videoId: '', externalUrl: 'https://media.example/retry', title: 'Video' }
  const prompt = downloadSlices['downloads.prompt'].open(input)
  const set = (option, value) => core.call('downloads.prompt.set', { ...input, option, value })
  await set('mode', 'video')
  await until(() => !prompt.read().loadingSizes)
  assert.equal(prompt.read().lookupError, 'Unable to download webpage: HTTP Error 429: Too Many Requests')
  assert.equal(prompt.read().options.qualities[0].size, undefined)

  // YouTube's bot check only leaves the formats out.
  extractionError = null
  extracted = { formats: [] }
  warnings = 'WARNING: [youtube] Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.\nWARNING: No video formats found!'
  await core.call('downloads.prompt.retryLookup', input)
  await until(() => !prompt.read().loadingSizes)
  assert.equal(prompt.read().lookupError, 'Sign in to confirm you’re not a bot.')

  warnings = ''
  extracted = {
    duration: 180,
    formats: [{ format_id: '360p', protocol: 'https', url: 'https://media.example/360p.mp4', ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'mp4a.40.2', width: 640, height: 360, filesize: 10000000 }],
  }
  await core.call('downloads.prompt.retryLookup', input)
  await until(() => !prompt.read().loadingSizes)
  assert.equal(prompt.read().lookupError, null)
  const { size } = prompt.read().options.qualities[0]
  assert.ok(size)

  // Arguments that keep the streams keep their sizes, and those for the container only hide that.
  await set('customArgs', '--write-description --sub-langs "en.*,-live_chat"')
  assert.deepEqual([prompt.read().options.qualities[0].size, prompt.read().options.containers[0].detail], [size, 'MP4'])
  await set('customArgs', '--remux-video mkv')
  assert.deepEqual([prompt.read().options.qualities[0].size, prompt.read().options.containers[0].detail], [size, undefined])
  for (const args of ['-f best', '-Sres:480', '--download-sections=*0-10', '-kx']) {
    await set('customArgs', args)
    assert.equal(prompt.read().options.qualities[0].size, undefined, args)
  }
})

test('chapters that only the feed of an episode lists are cut out, as yt-dlp cannot split the file at them', async () => {
  const chapters = [{ startSeconds: 0, endSeconds: 600, title: 'Welcome' }, { startSeconds: 600, endSeconds: 1700, title: 'Main topic' }]
  const input = {
    page: 'episode',
    videoId: '',
    externalUrl: 'https://media.example/episode.mp3',
    title: 'Episode',
    mediaInfo: { duration: null, formats: [], externalMetadata: { chapters, chaptersFromFeed: true } },
  }
  downloadSlices['downloads.prompt'].open(input)
  await core.call('downloads.prompt.set', { ...input, option: 'splitChapters', value: true })
  const requests = []
  download = payload => {
    requests.push([payload.title, payload.startTime, payload.endTime])
    return { id: requests.length + 20 }
  }
  assert.equal(await core.call('downloads.prompt.start', input), true)
  // The feed can state a shorter length than the file has.
  assert.deepEqual(requests, [['Episode - Welcome', '0:00:00', '0:10:00'], ['Episode - Main topic', '0:10:00', '']])
})

test('swipes save and link what a download is of, also without its files', async () => {
  await store.dispatch('grabAllProfiles', 'All Channels')
  await store.dispatch('grabAllPlaylists')
  await store.dispatch('addPlaylist', { _id: 'bookmarks', playlistName: 'Bookmarks', videos: [] })
  await store.dispatch('updateQuickBookmarkTargetPlaylistId', 'bookmarks')
  const file = videoId => ({ videoId, path: `/${videoId}.mp4`, title: videoId, author: 'Channel', authorId: 'channel', duration: 60 })
  const record = { status: 'completed', mode: 'video', title: 'Download', videoId: '', playlistId: '', playlistKey: '', files: [] }
  const downloads = {
    video: { ...record, id: 101, videoId: 'swipevideo1', availability: 'missing', files: [{ ...file('swipevideo1'), title: 'Video', available: false }] },
    playlist: { ...record, id: 102, playlistId: 'PLswipe', files: ['swipevideo2', 'swipevideo3', 'swipevideo3'].map(file) },
    own: { ...record, id: 103, playlistKey: 'mine', files: [file('swipevideo4')] },
    media: { ...record, id: 104, title: 'Episode', retryPayload: { externalUrl: 'https://media.example/episode.mp3?utm_source=feed' }, files: [{ ...file('episode'), path: '/episode.mp3' }] },
    sections: { ...record, id: 106, playlistId: 'PLsections', retryPayload: { startTime: '0:10' }, files: ['swipevideo5', 'swipevideo6'].map(file) },
    running: { ...record, id: 105, status: 'downloading', playlistId: 'PLswipe', files: [file('swipevideo2')] },
  }
  for (const download of Object.values(downloads)) store.commit('upsertYtDlpDownload', download)
  const input = { page: 'swipes' }
  downloadSlices['downloads.page'].open(input)
  const swipe = async (action, { id }) => {
    store.commit('setThumbnailLeftSwipeAction', action)
    return await core.call('downloads.swipe', { ...input, id, direction: 'left' })
  }
  const run = async (action, download) => {
    const { menu, item } = await swipe(action, download)
    return await core.call('menu.run', { menu, item: item.id })
  }
  const bookmarked = () => store.getters.getPlaylist('bookmarks').videos.map(({ videoId, title, lengthSeconds }) => [videoId, title, lengthSeconds])

  // Imported history can lack the title.
  await store.dispatch('updateHistory', { videoId: 'swipevideo1', title: 'swipevideo1', lengthSeconds: 0, watchProgress: 0, timeWatched: 1 })
  await run('quickBookmark', downloads.video)
  await run('quickBookmark', downloads.media)
  assert.deepEqual(bookmarked(), [['swipevideo1', 'Video', 60], ['https://media.example/episode.mp3?utm_source=feed', 'Episode', 60]])
  // A playlist is saved as a whole, and swiping again takes only its videos out.
  await run('quickBookmark', downloads.playlist)
  assert.deepEqual(bookmarked().slice(2).map(([id]) => id), ['swipevideo2', 'swipevideo3'])
  assert.equal((await swipe('quickBookmark', downloads.playlist)).item.undo, true)
  await run('quickBookmark', downloads.playlist)
  assert.equal(bookmarked().length, 2)
  // The files of sections don't tell how long their videos are. Those that don't load are still saved.
  store.commit('updateVideoCacheByChannel', {
    channelId: 'channel',
    entries: [{ videoId: 'swipevideo5', title: 'Feed', author: 'Channel', authorId: 'channel', published: 1, lengthSeconds: 300 }],
    timestamp: new Date(),
  })
  await run('quickBookmark', downloads.sections)
  const lengths = ({ videoId, lengthSeconds }) => [videoId, lengthSeconds]
  assert.deepEqual(store.getters.getPlaylist('bookmarks').videos.slice(2).map(lengths), [['swipevideo5', 300], ['swipevideo6', 0]])
  await run('addToPlaylist', downloads.sections)
  assert.deepEqual(store.getters.getToBeAddedToPlaylistVideoList.map(lengths), [['swipevideo5', 300], ['swipevideo6', 0]])
  await store.dispatch('hideAddToPlaylistPrompt')

  assert.equal((await run('addToPlaylist', downloads.video)).input.video.videoId, 'swipevideo1')
  await run('addToPlaylist', downloads.playlist)
  assert.deepEqual(store.getters.getToBeAddedToPlaylistVideoList.map(({ videoId }) => videoId), ['swipevideo2', 'swipevideo3'])
  await store.dispatch('hideAddToPlaylistPrompt')

  const copied = []
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { copied.push(text) } }, configurable: true })
  for (const name of ['video', 'playlist', 'media']) await run('copyYoutube', downloads[name])
  assert.deepEqual(copied, [
    'https://youtu.be/swipevideo1',
    'https://www.youtube.com/playlist?list=PLswipe',
    'https://media.example/episode.mp3',
  ])
  assert.notEqual(await swipe('share', downloads.video), null)
  // A user playlist has no address, also when only one of its videos was downloaded, and a running one lacks some of its videos.
  assert.equal(await swipe('share', downloads.own), null)
  assert.equal(await swipe('addToPlaylist', downloads.running), null)
})

test('plays the list as it is filtered and sorted, all of it or from one download on', async () => {
  const { ytDlp } = await import('../../src/renderer/helpers/ytDlp.js')
  const listDownloads = ytDlp.ytDlpListDownloads
  ytDlp.ytDlpListDownloads = async (ids = []) => ids.map(id => store.getters.getYtDlpDownloads[id])
  for (const id of Object.keys(store.getters.getYtDlpDownloads)) store.commit('removeYtDlpDownload', Number(id))
  store.commit('clearWatchQueue')
  for (const [id, title] of [[101, 'Song B'], [102, 'Song A'], [103, 'Talk'], [104, 'Song C']]) {
    store.commit('upsertYtDlpDownload', { id, title, videoId: `orderly${id}`, status: 'completed', mode: 'video', sizeBytes: 1, files: [{ videoId: `orderly${id}`, path: `content://documents/tree/root%2F${id}.mp4`, extension: 'mp4' }] })
  }
  const input = { page: 'playAll' }
  const page = downloadSlices['downloads.page'].open(input)
  await core.call('downloads.setFilter', { ...input, query: 'song', sort: 'title-asc' })
  assert.ok(page.read().playAll)
  const queued = () => store.getters.getWatchQueue.map(({ title }) => title)
  const { route } = await core.call('downloads.playAll', input)
  assert.match(route, /^\/watch\/orderly102\?/)
  // Its Watch page starts for the address it is opened with, whose file has characters that addresses encode
  assert.equal(takeQueuedPlayback(store.getters.getPresentedTabId ?? store.getters.getActiveTabId, resolveRoute(route).fullPath), true)
  assert.deepEqual(queued(), ['Song B', 'Song C'])
  const menu = await core.call('downloads.menu', { ...input, id: 101 })
  const item = menu.items.find(({ label }) => label === 'Play from here')
  assert.match((await core.call('menu.run', { menu: menu.id, item: item.id })).route, /^\/watch\/orderly101\?/)
  assert.deepEqual(queued(), ['Song C'])
  ytDlp.ytDlpListDownloads = listDownloads
})

test('removes only the files of selected downloads that the filters show and the app saved', async () => {
  for (const id of Object.keys(store.getters.getYtDlpDownloads)) store.commit('removeYtDlpDownload', Number(id))
  const saved = { status: 'completed', mode: 'video', destination: '/file.mp4', availability: 'available', files: [] }
  for (const download of [
    { id: 1, title: 'Birds one' },
    { id: 2, title: 'Birds two' },
    { id: 3, title: 'Birds of the user', imported: true },
    { id: 4, title: 'Birds without a file', availability: 'missing' },
    { id: 5, title: 'Birds not selected' },
    { id: 6, title: 'Hidden by the search' },
  ]) store.commit('upsertYtDlpDownload', { ...saved, ...download })
  const input = { page: 'selection' }
  const page = downloadSlices['downloads.page'].open(input)
  await core.call('downloads.setSelecting', { ...input, selecting: true })
  await core.call('downloads.toggleAllSelected', input)
  await core.call('downloads.toggleSelected', { ...input, id: 5 })
  await core.call('downloads.setFilter', { ...input, query: 'birds' })
  assert.equal(page.read().selection.all, 'mixed')

  const question = await core.call('downloads.runSelected', { ...input, action: 'remove' })
  assert.deepEqual(question.input.ids.toSorted(), [1, 2])
  const requests = []
  remove = ids => {
    requests.push(ids.toSorted())
    return [2]
  }
  await core.call(question.method, question.input)
  assert.deepEqual(requests, [[1, 2]])
  // The one that could not be removed stays, and doesn't keep the other
  assert.deepEqual(Object.keys(store.getters.getYtDlpDownloads), ['1', '3', '4', '5', '6'])
  assert.notEqual(page.read().selection, null)

  const clearing = await core.call('downloads.runSelected', { ...input, action: 'clear' })
  assert.deepEqual(clearing.input.ids.toSorted(), [1, 3, 4])
})
