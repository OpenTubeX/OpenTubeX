import { isOpenTubeXUrl } from './utils.js'

const ACCESS_CONTROL_PREFIX_RE = /^access-control-(allow|expose)-/i

/**
 * Reads a header case-insensitively directly from Electron's headers record
 * without constructing a `Headers` instance on every image/media request.
 * @param {Record<string, string | string[]> | undefined} headers
 * @param {string} lowerName
 * @returns {string | null}
 */
function readHeader(headers, lowerName) {
  if (!headers) return null
  const len = lowerName.length
  for (const key in headers) {
    if (key.length === len && key.toLowerCase() === lowerName) {
      const value = headers[key]
      if (value == null) return null
      return Array.isArray(value) ? value.join(', ') : String(value)
    }
  }
  return null
}

/**
 * The app is a native API client, including for user-configured HTTP servers.
 * Grant its renderer CORS access without disabling Chromium's other origin
 * protections or granting the same access to embedded pages and sandboxes.
 */
export class RendererCors {
  /** @type {Map<number, {frame: import('electron').WebFrameMain, origin: string, authenticated: boolean, method: string | null, headers: string | null, redirectUrl?: string}>} */
  requests = new Map()
  /** @type {string | null} */
  _lastFrameUrl = null
  /** @type {string | null} */
  _lastAppOrigin = null

  /**
   * Record final credentials while checking the renderer's unmodified origin.
   * @param {import('electron').OnBeforeSendHeadersListenerDetails} details
   * @param {string | null} [origin]
   */
  rememberRequest(details, origin = readHeader(details.requestHeaders, 'origin')) {
    const { frame, webContents, id } = details
    if (!origin || !frame || frame !== webContents?.mainFrame || !isOpenTubeXUrl(frame.url)) {
      this.requests.delete(id)
      return
    }

    let appOrigin
    if (frame.url === this._lastFrameUrl) {
      appOrigin = this._lastAppOrigin
    } else {
      const frameUrl = new URL(frame.url)
      appOrigin = `${frameUrl.protocol}//${frameUrl.host}`
      this._lastFrameUrl = frame.url
      this._lastAppOrigin = appOrigin
    }
    // Chromium changes Origin to null on a cross-origin redirect. Only accept
    // that for a request already authorized for this exact frame, or for the
    // preflight Chromium sends to its redirect target under a new request ID.
    let redirected = false
    if (origin === 'null') {
      if (this.requests.get(id)?.frame === frame) {
        redirected = true
      } else if (details.method === 'OPTIONS') {
        for (const request of this.requests.values()) {
          if (request.frame === frame && request.redirectUrl === details.url) {
            redirected = true
            break
          }
        }
      }
    }
    if (origin !== appOrigin && !redirected) {
      this.requests.delete(id)
      return
    }

    const reqHeaders = details.requestHeaders
    this.requests.set(id, {
      frame,
      origin,
      authenticated: readHeader(reqHeaders, 'authorization') !== null,
      method: details.method === 'OPTIONS' ? readHeader(reqHeaders, 'access-control-request-method') : null,
      headers: readHeader(reqHeaders, 'access-control-request-headers')
    })
  }

  /**
   * @param {import('electron').OnHeadersReceivedListenerDetails} details
   * @returns {import('electron').HeadersReceivedResponse}
   */
  allowResponse(details) {
    const request = this.requests.get(details.id)
    if (!request || request.frame !== details.frame ||
      details.frame !== details.webContents?.mainFrame || !isOpenTubeXUrl(details.frame.url)) {
      return {}
    }

    // Replace existing grants instead of emitting conflicting duplicate headers.
    /** @type {Record<string, string[]>} */
    // Without a prototype, so a header named `__proto__` stays a header
    const responseHeaders = Object.create(null)
    const sourceHeaders = details.responseHeaders
    if (sourceHeaders) {
      for (const name in sourceHeaders) {
        if (!ACCESS_CONTROL_PREFIX_RE.test(name)) {
          responseHeaders[name.toLowerCase()] = sourceHeaders[name]
        }
      }
    }
    responseHeaders['access-control-allow-origin'] = [request.origin]
    responseHeaders['access-control-allow-credentials'] = ['true']
    responseHeaders.vary = responseHeaders.vary ? [...responseHeaders.vary, 'Origin'] : ['Origin']
    const exposed = []
    for (const name in responseHeaders) {
      if (name !== 'set-cookie' && name !== 'set-cookie2') exposed.push(name)
    }
    responseHeaders['access-control-expose-headers'] = [exposed.join(', ')]

    if (request.origin === 'null' || request.authenticated) {
      // Do not reuse opaque-origin grants or account data after credentials change.
      responseHeaders['cache-control'] = ['no-store']
    }

    if (request.method) {
      responseHeaders['access-control-allow-methods'] = [request.method]
      if (request.headers) responseHeaders['access-control-allow-headers'] = [request.headers]
      // Native APIs need not implement OPTIONS. Only a browser-generated CORS
      // preflight gets a synthetic success; actual API error statuses survive.
      return { responseHeaders, statusLine: 'HTTP/1.1 204 No Content' }
    }

    return { responseHeaders }
  }

  /** @param {import('electron').OnBeforeRedirectListenerDetails} details */
  rememberRedirect({ id, redirectURL }) {
    const request = this.requests.get(id)
    if (request) request.redirectUrl = redirectURL
  }

  /** @param {{id: number}} details */
  forgetRequest({ id }) {
    this.requests.delete(id)
  }
}
