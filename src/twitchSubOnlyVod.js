import { TWITCH_CHAT_CLIENT_ID } from './twitchChatReplayRequest.js'
import { buildYtDlpStoryboardVtt } from './main/ytDlpStoryboard.js'
import { withRequestTimeout } from './sharedUtils.js'

const QUALITIES = [
  ['chunked', null, 60],
  ['1440p60', '2560x1440', 60],
  ['1080p60', '1920x1080', 60],
  ['720p60', '1280x720', 60],
  ['480p30', '854x480', 30],
  ['360p30', '640x360', 30],
  ['160p30', '284x160', 30]
]

export function getTwitchVodId(value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(url.hostname)) return null
    return /^\/videos\/(\d{1,20})\/?$/.exec(url.pathname)?.[1] ?? null
  } catch {
    return null
  }
}

function getVodPath(video, videoId) {
  const preview = new URL(video.seekPreviewsURL)
  if (preview.protocol !== 'https:' || preview.username || preview.password || preview.port ||
    !/(?:^|\.)(?:cloudfront\.net|jtvnw\.net|ttvnw\.net|twitch\.tv)$/.test(preview.hostname)) {
    throw new Error('Twitch VOD preview host is invalid')
  }
  const parts = preview.pathname.split('/')
  const storyboard = parts.findIndex(part => part.startsWith('storyboards'))
  const key = parts[storyboard - 1]
  if (storyboard < 2 || !/^[a-zA-Z0-9_-]+$/.test(key)) throw new Error('Twitch VOD preview path is invalid')

  const type = video.broadcastType?.toLowerCase()
  if (type === 'highlight') return quality => `/${key}/${quality}/highlight-${videoId}.m3u8`
  if (type === 'upload' && new Date(video.createdAt) < new Date('2023-02-03')) {
    const login = video.owner?.login
    if (!/^[a-zA-Z0-9_]+$/.test(login)) throw new Error('Twitch VOD owner is invalid')
    return quality => `/${login}/${videoId}/${key}/${quality}/index-dvr.m3u8`
  }
  return quality => `/${key}/${quality}/index-dvr.m3u8`
}

function codecFromMp4Init(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const typeAt = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4))
  for (let stsd = 4; stsd + 20 <= bytes.length; stsd++) {
    if (typeAt(stsd) !== 'stsd') continue
    const size = view.getUint32(stsd - 4)
    if (size < 24 || stsd - 4 + size > bytes.length) continue
    let entry = stsd + 12
    const entryCount = view.getUint32(stsd + 8)
    for (let index = 0; index < entryCount && entry + 8 <= stsd - 4 + size; index++) {
      const entrySize = view.getUint32(entry)
      if (entrySize < 86 || entry + entrySize > stsd - 4 + size) break
      const codec = typeAt(entry + 4)
      for (let child = entry + 86; child + 8 <= entry + entrySize;) {
        const childSize = view.getUint32(child)
        if (childSize < 8 || child + childSize > entry + entrySize) break
        const data = child + 8
        if (codec === 'avc1' && typeAt(child + 4) === 'avcC' && childSize >= 12) {
          return `avc1.${Array.from(bytes.subarray(data + 1, data + 4), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()}`
        }
        if (['hvc1', 'hev1'].includes(codec) && typeAt(child + 4) === 'hvcC' && childSize >= 21 && bytes[data] === 1) {
          const profile = `${['', 'A', 'B', 'C'][bytes[data + 1] >> 6]}${bytes[data + 1] & 31}`
          let compatibility = view.getUint32(data + 2)
          let reversed = 0
          for (let bit = 0; bit < 32; bit++) {
            reversed = (reversed << 1) | (compatibility & 1)
            compatibility >>>= 1
          }
          const constraints = Array.from(bytes.subarray(data + 6, data + 12))
          while (constraints.at(-1) === 0) constraints.pop()
          const constraintSuffix = constraints.length
            ? `.${constraints.map(byte => byte.toString(16).padStart(2, '0').toUpperCase()).join('.')}`
            : ''
          const tier = bytes[data + 1] & 0x20 ? 'H' : 'L'
          return `${codec}.${profile}.${(reversed >>> 0).toString(16).toUpperCase()}.${tier}${bytes[data + 12]}${constraintSuffix}`
        }
        child += childSize
      }
      entry += entrySize
    }
  }
  return null
}

function codecFromTransportStream(bytes) {
  for (let offset = 0; offset + 7 <= bytes.length; offset++) {
    if (bytes[offset] !== 0 || bytes[offset + 1] !== 0 || bytes[offset + 2] !== 1 || bytes[offset + 3] !== 0x67) continue
    return `avc1.${Array.from(bytes.subarray(offset + 4, offset + 7), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()}`
  }
  return null
}

async function probeQuality(url, fetcher, signal) {
  try {
    const response = await fetcher(url, {
      headers: { Range: 'bytes=0-4095' },
      signal: withRequestTimeout(signal, 10_000)
    })
    if (!response.ok) return null
    const body = await response.text()
    if (!body.startsWith('#EXTM3U')) return null
    const segmentPath = body.split('\n').map(line => line.trim())
      .find(line => line && !line.startsWith('#') && /\.ts(?:\?.*)?$/.test(line))
    if (segmentPath) {
      const segmentUrl = new URL(segmentPath, url)
      segmentUrl.pathname = segmentUrl.pathname.replace(/-unmuted\.ts$/, '-muted.ts')
      if (segmentUrl.origin !== new URL(url).origin) return null
      const segment = await fetcher(segmentUrl.href, {
        headers: { Range: 'bytes=0-65535' },
        responseType: 'arraybuffer',
        signal: withRequestTimeout(signal, 10_000)
      })
      if (!segment.ok) return null
      return codecFromTransportStream(new Uint8Array(await segment.arrayBuffer()))
    }
    if (body.includes('.mp4')) {
      const initPath = body.match(/^#EXT-X-MAP:.*?\bURI="([^"]+)"/m)?.[1]
      if (!initPath) return null
      const initUrl = new URL(initPath, url)
      if (initUrl.origin !== new URL(url).origin) return null
      const init = await fetcher(initUrl.href, {
        headers: { Range: 'bytes=0-4095' },
        responseType: 'arraybuffer',
        signal: withRequestTimeout(signal, 10_000)
      })
      if (!init.ok) return null
      return codecFromMp4Init(new Uint8Array(await init.arrayBuffer()))
    }
  } catch (error) {
    // This quality is unavailable, unless the caller gave up
    if (signal?.aborted) throw error
  }
  return null
}

async function fetchStoryboard(preview, duration, fetcher, signal) {
  if (!Number.isFinite(duration) || duration <= 0) return null
  try {
    const response = await fetcher(preview.href, { signal: withRequestTimeout(signal, 1000) })
    if (!response.ok) return null
    const metadata = await response.json()
    if (!Array.isArray(metadata)) return null
    const formats = metadata.flatMap(spec => {
      if (!spec || ![spec.width, spec.height, spec.rows, spec.cols, spec.count].every(value => Number.isInteger(value) && value > 0) ||
        !Array.isArray(spec.images) || spec.images.length === 0 ||
        !spec.images.every(image => typeof image === 'string' && image !== '')) return []
      const urls = spec.images.map(image => new URL(image, preview))
      if (urls.some(url => url.origin !== preview.origin || url.username || url.password)) return []
      return [{
        protocol: 'mhtml',
        width: spec.width,
        height: spec.height,
        rows: spec.rows,
        columns: spec.cols,
        fps: spec.count / duration,
        fragments: urls.map(url => ({ url: url.href }))
      }]
    })
    return buildYtDlpStoryboardVtt(formats, duration)
  } catch {
    // Thumbnails are optional; missing previews must not prevent playback.
    return null
  }
}

async function buildPlaylist(preview, path, fetcher, signal) {
  const variants = await Promise.all(QUALITIES.map(async ([quality, resolution, frameRate]) => {
    const url = new URL(path(quality), preview).href
    const codec = await probeQuality(url, fetcher, signal)
    if (!codec) return null
    const attributes = [
      `BANDWIDTH=${quality === 'chunked' ? 8534000 : Number.parseInt(quality) * 7000}`,
      `CODECS="${codec},mp4a.40.2"`,
      ...(resolution ? [`RESOLUTION=${resolution}`] : []),
      `FRAME-RATE=${frameRate}`
    ]
    return `#EXT-X-STREAM-INF:${attributes.join(',')}\n${url}`
  }))
  const available = variants.filter(Boolean)
  if (available.length === 0) throw new Error('Twitch VOD has no accessible qualities')
  return `#EXTM3U\n${available.join('\n')}\n`
}

/**
 * @param {string} query
 * @param {(url: string, options?: object) => Promise<Response>} fetcher
 * @param {string | null} [accessToken] the Twitch account's, which unlocks what it may watch, such as 1440p
 * @param {AbortSignal} [signal]
 */
export async function queryTwitch(query, fetcher, accessToken = null, signal) {
  const response = await fetcher('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: {
      'Client-ID': TWITCH_CHAT_CLIENT_ID,
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `OAuth ${accessToken}` } : {})
    },
    body: JSON.stringify({ query }),
    signal: withRequestTimeout(signal, 10_000)
  })
  // A sign-in that ended still plays what everyone may watch. The app notices
  // the ended sign-in when it checks it.
  if (response.status === 401 && accessToken) return await queryTwitch(query, fetcher, null, signal)
  if (!response.ok) throw new Error(`Twitch's API returned HTTP ${response.status}`)
  return (await response.json())?.data
}

/**
 * The master playlist of a VOD with the qualities the Twitch account may
 * watch, which include 1440p, unlike the ones yt-dlp loads without it.
 * @param {string} videoId
 * @param {(url: string, options?: object) => Promise<Response>} fetcher
 * @param {string} accessToken
 * @param {AbortSignal} [signal]
 * @returns {Promise<string | null>} null when Twitch gives no access to it
 */
export async function fetchTwitchVodManifestUrl(videoId, fetcher, accessToken, signal) {
  if (!/^\d{1,20}$/.test(videoId)) return null
  const token = (await queryTwitch(
    `query { videoPlaybackAccessToken(id: "${videoId}", params: { platform: "web", playerBackend: "mediaplayer", playerType: "site" }) { value signature } }`,
    fetcher,
    accessToken,
    signal
  ))?.videoPlaybackAccessToken
  if (typeof token?.value !== 'string' || typeof token.signature !== 'string') return null
  const url = new URL(`https://usher.ttvnw.net/vod/${videoId}.m3u8`)
  url.search = new URLSearchParams({
    allow_source: 'true',
    allow_audio_only: 'true',
    allow_spectre: 'true',
    platform: 'web',
    player: 'twitchweb',
    supported_codecs: 'av1,h265,h264',
    playlist_include_framerate: 'true',
    sig: token.signature,
    token: token.value
  }).toString()
  return url.href
}

/**
 * Twitch records an ongoing broadcast into a growing EVENT playlist, unlike the
 * live playlist, which only holds the last few seconds.
 * @param {string} login
 * @param {(url: string, options?: object) => Promise<Response>} fetcher
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ playlist: string, startedAt: number } | null>} null when the
 * channel is offline or keeps no VODs. `startedAt` is when the recording begins, in ms since the epoch.
 */
export async function fetchTwitchLiveVod(login, fetcher, signal) {
  if (!/^[a-zA-Z0-9_]{1,25}$/.test(login)) return null
  const data = await queryTwitch(`query { user(login: "${login}") { stream { createdAt archiveVideo { id status broadcastType seekPreviewsURL } } } }`, fetcher, null, signal)
  const stream = data?.user?.stream
  const video = stream?.archiveVideo
  const startedAt = Date.parse(stream?.createdAt)
  if (video?.status !== 'RECORDING' || !video.seekPreviewsURL || !/^\d{1,20}$/.test(video.id) || !Number.isFinite(startedAt)) return null
  const playlist = await buildPlaylist(new URL(video.seekPreviewsURL), getVodPath(video, video.id), fetcher, signal)
  return { playlist, startedAt }
}

/**
 * @param {string} videoId
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {AbortSignal} [signal]
 */
async function queryVideo(videoId, fetcher, signal) {
  return (await queryTwitch(`query { video(id: "${videoId}") { title description lengthSeconds viewCount createdAt broadcastType seekPreviewsURL previewThumbnailURL(width: 320, height: 180) owner { login displayName profileImageURL(width: 70) } } }`, fetcher, null, signal))?.video ?? null
}

function toVideoDetails(video) {
  return {
    title: video.title ?? null,
    description: video.description ?? null,
    duration: video.lengthSeconds ?? null,
    viewCount: video.viewCount ?? null,
    createdAt: video.createdAt ?? null,
    thumbnail: video.previewThumbnailURL ?? null,
    owner: video.owner ?? null
  }
}

/**
 * The details of a VOD, without its playlist.
 * @param {string} videoId
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {AbortSignal} [signal]
 */
export async function fetchTwitchVodDetails(videoId, fetcher, signal) {
  if (!/^\d{1,20}$/.test(videoId)) return null
  const video = await queryVideo(videoId, fetcher, signal)
  return video ? toVideoDetails(video) : null
}

/**
 * @param {string} videoId
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {AbortSignal} [signal]
 */
export async function fetchTwitchSubOnlyVod(videoId, fetcher, signal) {
  if (!/^\d{1,20}$/.test(videoId)) return null
  const video = await queryVideo(videoId, fetcher, signal)
  if (!video?.seekPreviewsURL) throw new Error('Twitch VOD preview is unavailable')
  const preview = new URL(video.seekPreviewsURL)
  const path = getVodPath(video, videoId)
  const storyboard = fetchStoryboard(preview, video.lengthSeconds, fetcher, signal)
  const playlist = await buildPlaylist(preview, path, fetcher, signal)
  const storyboardVtt = await storyboard
  // A failed preview is optional, but one the caller aborted must not complete the lookup
  signal?.throwIfAborted()

  return {
    playlist,
    storyboardVtt,
    video: toVideoDetails(video)
  }
}
