import http, { createServer } from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'
import { fetchCastMedia } from './castMediaServer.js'

/**
 * `resolveAddresses` validates every hop, like the Cast relay, so redirects cannot reach private hosts.
 * `getHeaders` resolves credentials for each hop, so redirects only receive those scoped to their URL.
 * `resolveProxy` routes each hop, so a configured proxy refuses the relay instead of being bypassed.
 */
export function createMediaServer(mediaUrl, deviceAddress, token, getHeaders = () => ({}), resolveAddresses = async () => null,
  resolveProxy = async () => 'DIRECT') {
  return createServer(async (request, response) => {
    if (
      request.url !== `/${token}/video.mp4` ||
      !['GET', 'HEAD'].includes(request.method) ||
      request.socket.remoteAddress?.replace(/^::ffff:/, '') !== deviceAddress
    ) {
      response.writeHead(404).end()
      return
    }
    // The host alone, as media addresses hold signed tokens. Not when the receiver hung up.
    const logFailure = error => {
      if (!response.destroyed) console.error('Could not relay DLNA media from %s:', URL.parse(mediaUrl)?.host, error.message || error.code)
    }
    try {
      const controller = new AbortController()
      response.on('close', () => controller.abort())
      const timeout = setTimeout(() => controller.abort(), 10_000)
      let upstream
      let url = new URL(mediaUrl)
      try {
        for (let redirects = 0; ; redirects++) {
          const addresses = await resolveAddresses(url)
          if (!addresses) throw new Error('Media address is not allowed')
          const headers = new Headers(getHeaders(url.href))
          headers.set('Accept-Encoding', 'identity')
          if (request.headers.range) headers.set('Range', request.headers.range)
          upstream = await fetchCastMedia(url.protocol === 'https:' ? https : http, url, {
            method: request.method,
            headers,
            signal: controller.signal,
            addresses,
            proxy: await resolveProxy(url.href)
          })
          const location = upstream.headers.get('location')
          if (![301, 302, 303, 307, 308].includes(upstream.status) || !location) break
          if (redirects >= 5) throw new Error('Too many media redirects')
          const nextUrl = new URL(location, url)
          if (!['http:', 'https:'].includes(nextUrl.protocol)) throw new Error('Unsupported media redirect')
          await upstream.body?.cancel()
          url = nextUrl
        }
      } finally {
        clearTimeout(timeout)
      }
      const responseHeaders = { 'content-type': 'video/mp4', 'transfermode.dlna.org': 'Streaming' }
      // The body is decoded, so lengths and ranges of an encoded response don't apply to it.
      const encoding = upstream.headers.get('content-encoding')
      for (const name of encoding && encoding !== 'identity' ? [] : ['content-length', 'content-range', 'accept-ranges']) {
        const value = upstream.headers.get(name)
        if (value) responseHeaders[name] = value
      }
      response.writeHead(upstream.status, responseHeaders)
      if (request.method === 'HEAD' || !upstream.body) {
        await upstream.body?.cancel()
        response.end()
        return
      }
      const stream = Readable.fromWeb(upstream.body)
      response.on('close', () => stream.destroy())
      stream.on('error', error => {
        logFailure(error)
        response.destroy()
      }).pipe(response)
    } catch (error) {
      logFailure(error)
      if (!response.headersSent) response.writeHead(502).end()
      else response.destroy()
    }
  })
}
