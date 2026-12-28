// Forwards the app's requests to YouTube and streams the answers back. A web
// page may neither read YouTube's answers nor set these headers itself. In
// other browsers, the Local API extension changes them (browser-extension/rules.json).
import https from 'node:https'
import { pipeline } from 'node:stream'

import { FINAL_URL_HEADER, isServedByYouTube, REDIRECT_HEADER, YOUTUBE_PATH } from '../youtubeRoute.js'

const MAX_REDIRECTS = 5
const IDLE_TIMEOUT_MS = 30000

// YouTube answers a TV's browser with its TV pages, which the local API can't read.
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36'

const DROPPED_REQUEST_HEADERS = /^(?:host|connection|keep-alive|transfer-encoding|upgrade|te|trailer|cookie|authorization|origin|referer|user-agent|dnt|sec-.*|proxy-.*|x-opentubex-.*)$/
const DROPPED_RESPONSE_HEADERS = /^(?:connection|keep-alive|transfer-encoding|upgrade|trailer|set-cookie|location|alt-svc|strict-transport-security|content-security-policy.*|report-to|reporting-endpoints|nel|clear-site-data|access-control-.*|cross-origin-.*)$/

const agent = new https.Agent({ keepAlive: true, maxSockets: 32 })

/**
 * @param {string | URL} address
 * @param {URL} [base]
 * @returns {URL | null} null unless it is one of YouTube's
 */
function parseYouTubeUrl(address, base) {
  // webOS' Node.js 20 has no URL.parse().
  try {
    const url = new URL(address, base)
    return isServedByYouTube(url) ? url : null
  } catch {
    return null
  }
}

/**
 * @param {import('node:http').IncomingHttpHeaders} headers
 * @param {RegExp} dropped
 * @returns {import('node:http').OutgoingHttpHeaders}
 */
function withoutHeaders(headers, dropped) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.test(name)))
}

/**
 * @param {URL} url
 * @param {import('node:http').IncomingHttpHeaders} original
 */
function getRequestHeaders(url, original) {
  const headers = withoutHeaders(original, DROPPED_REQUEST_HEADERS)
  headers['user-agent'] = USER_AGENT
  headers.origin = 'https://www.youtube.com'
  headers.referer = url.hostname === 'www.youtube.com' && url.pathname === '/api/timedtext'
    ? 'https://www.youtube.com/sw.js'
    : 'https://www.youtube.com/'
  if (/(?:^|\.)youtube\.com$/.test(url.hostname)) headers['x-youtube-bootstrap-logged-in'] = 'false'
  return headers
}

/**
 * Answers a request such as /youtube/www.youtube.com/robots.txt.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
export function forwardToYouTube(request, response) {
  const fail = status => {
    if (response.headersSent) response.destroy()
    else response.writeHead(status).end()
  }
  // Browsers set this header themselves, so other websites cannot use the service.
  if (request.headers['sec-fetch-site'] !== 'same-origin') return fail(403)
  const { method } = request
  if (!['GET', 'HEAD', 'POST'].includes(method)) return fail(405)
  const target = parseYouTubeUrl(`https://${request.url.slice(YOUTUBE_PATH.length)}`)
  if (target === null) return fail(403)
  // A body that was sent is gone, so only requests without one can be repeated elsewhere.
  const followsRedirects = method !== 'POST' && request.headers[REDIRECT_HEADER] !== 'manual'

  let current
  // The page gave up, for example because another video was opened.
  response.on('close', () => { if (!response.writableFinished) current.destroy() })

  const forward = (url, redirects) => {
    const sent = https.request(url, { method, agent, headers: getRequestHeaders(url, request.headers) }, answer => {
      const { location } = answer.headers
      if (followsRedirects && answer.statusCode >= 300 && answer.statusCode < 400 && location !== undefined) {
        answer.resume()
        const next = parseYouTubeUrl(location, url)
        if (next === null || redirects >= MAX_REDIRECTS) return fail(502)
        return forward(next, redirects + 1)
      }
      response.writeHead(answer.statusCode, {
        ...withoutHeaders(answer.headers, DROPPED_RESPONSE_HEADERS),
        [FINAL_URL_HEADER]: url.href,
      })
      pipeline(answer, response, () => {})
    })
    current = sent
    sent.setTimeout(IDLE_TIMEOUT_MS, () => sent.destroy(new Error('timeout')))
    sent.on('error', () => { if (!response.destroyed) fail(502) })
    if (method === 'POST') request.pipe(sent)
    else sent.end()
  }
  forward(target, 0)
}
