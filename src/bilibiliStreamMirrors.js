// @ts-check
import { platformRequest } from './platforms/request.js'

const REQUEST_TIMEOUT_MS = 3000

/** @param {unknown} url */
const pathOf = url => typeof url === 'string' ? URL.parse(url)?.pathname : undefined

/**
 * Bilibili has each stream on two servers and assigns one at random. Either can
 * take many seconds to send a part of a video, and its own player then uses the
 * other one, but yt-dlp only returns the assigned server. Asks Bilibili for both
 * and adds the other one as `mirror_url` to the formats.
 * @template {Record<string, any>} T
 * @param {T} info yt-dlp's playback metadata
 * @param {import('./platforms/types.js').PlatformFetch} fetch
 * @returns {Promise<T>}
 */
export async function addBilibiliStreamMirrors(info, fetch) {
  const [, bvid, aid] = /^https?:\/\/(?:www|m)\.bilibili\.com\/video\/(?:(BV[\dA-Za-z]{10})|av(\d+))(?:[/?#]|$)/.exec(info.webpage_url) ?? []
  const formats = Array.isArray(info.formats) ? info.formats : []
  // The files are named after the part of the video that they belong to
  const cid = formats.map(format => /^\/upgcxcode\/\d+\/\d+\/(\d+)\//.exec(pathOf(format.url) ?? '')?.[1]).find(Boolean)
  if ((!bvid && !aid) || !cid) return info
  try {
    const query = new URLSearchParams({ ...(bvid ? { bvid } : { avid: aid }), cid, fnval: '4048', fourk: '1', try_look: '1' })
    const answer = await platformRequest(fetch, `https://api.bilibili.com/x/player/playurl?${query}`, {
      platform: 'Bilibili',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    /** @type {Map<string, string[]>} */
    const servers = new Map()
    for (const stream of [...answer?.data?.dash?.video ?? [], ...answer?.data?.dash?.audio ?? []]) {
      const urls = [stream.baseUrl, ...stream.backupUrl ?? []].filter(url => typeof url === 'string' && url.startsWith('https://'))
      const path = pathOf(urls[0])
      if (path) servers.set(path, urls)
    }
    return {
      ...info,
      formats: formats.map(format => {
        const host = URL.parse(format.url)?.host
        const mirror = servers.get(pathOf(format.url) ?? '')?.find(url => URL.parse(url)?.host !== host)
        return mirror ? { ...format, mirror_url: mirror } : format
      })
    }
  } catch {
    // The assigned servers still play the video
    return info
  }
}
