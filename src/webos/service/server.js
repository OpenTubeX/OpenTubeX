// Serves the web app, and YouTube's answers, to this TV only.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { pipeline } from 'node:stream'

import { YOUTUBE_PATH } from '../youtubeRoute.js'
import { forwardToYouTube } from './youtube.js'

const CONTENT_TYPES = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}
// Names with a hash of the content, which therefore never changes
const HASHED_NAME = /(?:^|[./])[\da-f]{16}\.\w+$/

/**
 * @param {string} root
 * @param {string} requestPath
 * @returns {string | null} null for a path outside `root`
 */
function resolveFile(root, requestPath) {
  let decoded
  try {
    decoded = decodeURIComponent(requestPath)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  const file = path.join(root, decoded.endsWith('/') ? `${decoded}index.html` : decoded)
  return file.startsWith(root + path.sep) ? file : null
}

/** @param {string} root the folder with the web app */
export function createAppServer(root) {
  const server = http.createServer(async (request, response) => {
    const refuse = status => { response.writeHead(status).end() }
    // A website that points its own name at 127.0.0.1 must not get an answer.
    if (request.headers.host !== `127.0.0.1:${server.address().port}`) return refuse(403)
    if (request.url.startsWith(YOUTUBE_PATH)) return forwardToYouTube(request, response)
    if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405)
    const file = resolveFile(root, request.url.split('?')[0])
    const info = file && await stat(file).catch(() => null)
    if (!info?.isFile()) return refuse(404)
    response.writeHead(200, {
      'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': HASHED_NAME.test(file) ? 'max-age=31536000, immutable' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      // Only frame.html may put the app in a frame.
      'Content-Security-Policy': "frame-ancestors 'self'",
    })
    if (request.method === 'HEAD') response.end()
    else pipeline(createReadStream(file), response, () => {})
  })
  return server
}
