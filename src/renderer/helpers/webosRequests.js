import { FINAL_URL_HEADER, isServedByYouTube, REDIRECT_HEADER, YOUTUBE_PATH } from '../../webos/youtubeRoute.js'

// Loaded before anything else can keep a reference to `fetch`.
if (process.env.IS_WEBOS) {
  const windowFetch = window.fetch.bind(window)

  // YouTube's answers come through the TV's service, see src/webos/service/youtube.js.
  window.fetch = async (input, init) => {
    const original = input instanceof Request ? input : null
    const url = URL.parse(original?.url ?? input, location.href)
    if (!isServedByYouTube(url)) return windowFetch(input, init)

    const headers = new Headers(init?.headers ?? original?.headers)
    if ((init?.redirect ?? original?.redirect) === 'manual') headers.set(REDIRECT_HEADER, 'manual')
    const response = await windowFetch(YOUTUBE_PATH + url.hostname + url.pathname + url.search, {
      method: init?.method ?? original?.method,
      headers,
      // Chromium only uploads a stream, which is all a Request offers, over HTTP/2.
      body: init?.body ?? (original?.body ? await original.arrayBuffer() : undefined),
      signal: init?.signal ?? original?.signal,
      cache: init?.cache ?? original?.cache,
      priority: init?.priority,
    })
    // Playback continues at the video server that answered.
    const finalUrl = response.headers.get(FINAL_URL_HEADER)
    if (finalUrl !== null) Object.defineProperty(response, 'url', { value: finalUrl })
    return response
  }
}
