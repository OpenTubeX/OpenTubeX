// Opens watch pages of the native app's core in Node, for tests that act as its
// player: with an Invidious server that knows any video, and a playlist.
import { connectNativeCore, until } from './native-core.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { watchApi } = await import('../../src/nativeCore/api/watch.js')
const { commentsApi } = await import('../../src/nativeCore/api/comments.js')
const { playlistSessionApi } = await import('../../src/nativeCore/api/playlistSession.js')
const { sponsorBlockApi } = await import('../../src/nativeCore/api/sponsorblock.js')
const { findSession, openSessions } = await import('../../src/nativeCore/watch/sessions.js')
const { DBHistoryHandlers } = await import('../../src/datastores/handlers/index.js')

export const core = await connectNativeCore(watchApi, commentsApi, playlistSessionApi, sponsorBlockApi)

export const PLAYLIST_ID = 'PLexampleplaylist0000000'
export const PLAYLIST = ['playlistv01', 'playlistv02', 'playlistv03', 'playlistv04']
export const DURATION = 100

const stream = (videoId, itag, type, extra) => ({
  itag: String(itag),
  type,
  url: `https://media.example/videoplayback?expire=${Math.floor(Date.now() / 1000) + 21600}&itag=${itag}&id=${videoId}`,
  bitrate: '100000',
  init: '0-700',
  index: '701-1000',
  clen: '1000000',
  lmt: '1700000000000000',
  projectionType: 'RECTANGULAR',
  ...extra,
})

/** What the server says about a video beside its usual answer, by ID. @type {Record<string, object>} */
export const videos = {}

/** Pages of a video's comments by their continuation, which is empty for the first one. @type {Record<string, Record<string, { comments: object[], continuation?: string }>>} */
export const comments = {}

const invidiousVideo = videoId => ({
  title: `Video ${videoId}`,
  videoId,
  author: 'Example channel',
  authorId: 'UCexamplechannel00000000',
  authorThumbnails: [],
  videoThumbnails: [{ quality: 'maxres', url: `/vi/${videoId}/maxres.jpg`, width: 1280, height: 720 }],
  storyboards: [],
  description: '',
  descriptionHtml: '',
  published: 1700000000,
  viewCount: 10,
  subCountText: '10',
  lengthSeconds: DURATION,
  genre: 'Education',
  allowedRegions: ['US'],
  isFamilyFriendly: true,
  isListed: true,
  captions: [],
  recommendedVideos: [],
  adaptiveFormats: [
    stream(videoId, 137, 'video/mp4; codecs="avc1.640028"', { qualityLabel: '1080p', fps: 30, size: '1920x1080' }),
    stream(videoId, 140, 'audio/mp4; codecs="mp4a.40.2"', { audioQuality: 'AUDIO_QUALITY_MEDIUM', audioSampleRate: 44100, audioChannels: 2 }),
  ],
  formatStreams: [stream(videoId, 18, 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', { qualityLabel: '360p', fps: 30, size: '640x360' })],
  ...videos[videoId],
})

globalThis.fetch = async url => {
  const { pathname, searchParams } = new URL(url)
  const [, resource, id] = /^\/api\/v1\/(\w+)\/([\w-]+)$/.exec(pathname) ?? []
  if (resource === 'videos') return Response.json(invidiousVideo(id))
  if (resource === 'comments') return Response.json({ commentCount: 0, comments: [], ...comments[id]?.[searchParams.get('continuation') ?? ''] })
  if (resource === 'playlists') {
    return Response.json({
      title: 'Example playlist',
      playlistId: id,
      author: 'Example channel',
      authorId: 'UCexamplechannel00000000',
      authorThumbnails: [],
      videoCount: PLAYLIST.length,
      videos: searchParams.get('page') > 1
        ? []
        : PLAYLIST.map((videoId, index) => ({ ...invidiousVideo(videoId), index })),
    })
  }
  return Response.json({}, { status: 404 })
}

for (const [setting, value] of Object.entries({ BackendPreference: 'invidious', BackendFallback: false, PlayNextVideo: true })) {
  store.commit(`set${setting}`, value)
}
store.commit('setCurrentInvidiousInstance', 'https://invidious.example')

/** Opens a page and acts as the native player of what it loads. */
export async function openPage(route, input = {}) {
  const from = core.events.length
  const { sessionId } = await core.call('watch.open', { tabId: 'tab', route, ...input })
  const events = name => core.events.slice(from).filter(({ event, data }) => event === name && data.sessionId === sessionId).map(({ data }) => data)
  const commands = name => events('watch.player').filter(({ command }) => command === name)
  const page = {
    sessionId,
    events,
    commands,
    navigations: () => events('watch.navigate'),
    titles: () => events('watch.title').map(({ title }) => title),
    get vm() { return findSession({ sessionId }).vm.value },
    /** Waits for the source with this number, from 1 on. */
    load: number => until(() => commands('load')[number - 1]),
    report: (load, name, state, data) => core.call('watch.playerEvent', { sessionId, playerId: load.playerId, name, data, state }),
    async play(load, position) {
      await page.report(load, 'loaded', { duration: DURATION, position, paused: false }, { duration: DURATION, width: 1920, height: 1080 })
      await page.report(load, 'play', { position, paused: false, intended: true })
      await page.report(load, 'playing', { position, paused: false, intended: true, hasPosition: true })
      // The history starts once a few seconds have played
      for (let second = Math.max(0, position - 6); second <= position; second++) await page.report(load, 'timeupdate', { position: second })
    },
  }
  return page
}

/** In whole seconds, as the position runs on between two reports of the player. */
export async function savedPosition(videoId) {
  const entry = (await DBHistoryHandlers.find()).find(saved => saved.videoId === videoId)
  return entry ? Math.floor(entry.watchProgress) : null
}

export async function closePages() {
  for (const { id } of openSessions()) await core.call('watch.close', { sessionId: id })
}
