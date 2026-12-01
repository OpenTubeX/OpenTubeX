import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import { connect } from 'node:net'

/**
 * YouTube answers datacenter IPs, such as CI runners', with bot checks. With
 * `E2E_YOUTUBE_PROXY` (host:port of an HTTP proxy on a residential
 * connection), network tests hand the app a local proxy through the proxy
 * environment variables, like the egress blocker. It tunnels the YouTube hosts
 * that check for bots through that proxy and connects to everything else,
 * such as thumbnails, directly. Chromium's PAC support would do the same, but
 * its resolver restarts during a run and sends requests directly meanwhile.
 */

// Keep in sync with the proxy's allowlist.
const PROXIED_DOMAINS = ['youtube.com', 'youtube-nocookie.com', 'googlevideo.com', 'youtubei.googleapis.com', 'jnn-pa.googleapis.com']

/** @param {string} hostname */
function isProxiedHost(hostname) {
  return PROXIED_DOMAINS.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))
}

/** @type {Promise<string> | undefined} */
let routerUrl

/**
 * @param {import('node:net').Socket} a
 * @param {import('node:net').Socket} b
 */
function pipeBothWays(a, b) {
  a.on('error', () => b.destroy())
  b.on('error', () => a.destroy())
  a.pipe(b)
  b.pipe(a)
}

/**
 * Splits host:port without URL parsing, which drops the scheme's default port.
 * @param {string} value
 */
function splitHostPort(value) {
  const separator = value.lastIndexOf(':')
  return { host: value.slice(0, separator).replace(/^\[|\]$/g, ''), port: Number(value.slice(separator + 1)) }
}

/**
 * @param {import('node:net').Socket} socket
 * @param {string} host
 * @param {number} port
 * @param {Buffer} head
 */
function connectDirectly(socket, host, port, head) {
  const direct = connect(port, host, () => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    direct.write(head)
    pipeBothWays(socket, direct)
  })
  direct.on('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'))
}

/** @param {string} upstream host:port */
function startRouter(upstream) {
  const upstreamProxy = splitHostPort(upstream)

  // Plain HTTP requests carry the absolute URL. YouTube serves none of its
  // bot-checked hosts over plain HTTP, so they go directly.
  const server = createServer((request, response) => {
    const forwarded = httpRequest(request.url ?? '', { method: request.method, headers: request.headers }, upstreamResponse => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers)
      upstreamResponse.pipe(response)
    })
    forwarded.on('error', () => response.destroy())
    request.pipe(forwarded)
  })

  server.on('connect', (request, socket, head) => {
    // The HTTP server no longer handles errors on a CONNECT socket. Without a
    // listener, an app that resets it while exiting crashes the test worker.
    socket.on('error', () => socket.destroy())
    const target = request.url ?? ''
    const { host, port } = splitHostPort(target)

    if (!isProxiedHost(host)) {
      connectDirectly(socket, host, port, head)
      return
    }

    // Repeat the CONNECT to the upstream proxy and relay its answer as is.
    // When the proxy stops answering during a run, connect directly instead.
    let connected = false
    const tunnel = connect(upstreamProxy.port, upstreamProxy.host, () => {
      connected = true
      tunnel.setTimeout(0)
      tunnel.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`)
      tunnel.write(head)
      pipeBothWays(socket, tunnel)
    })
    tunnel.setTimeout(5000, () => tunnel.destroy(new Error('The YouTube proxy did not answer')))
    tunnel.on('error', () => {
      if (connected) return
      connectDirectly(socket, host, port, head)
    })
  })
  server.on('clientError', (_error, socket) => socket.destroy())
  server.listen(0, '127.0.0.1')
  // Keeps no worker alive after its last test.
  server.unref()
  return once(server, 'listening').then(() => `http://127.0.0.1:${server.address().port}`)
}

/** @returns {Promise<Record<string, string>>} */
export async function youtubeProxyEnv() {
  const upstream = process.env.E2E_YOUTUBE_PROXY
  if (!upstream) return {}
  routerUrl ??= startRouter(upstream)
  const url = await routerUrl
  // Chromium also bypasses loopback hosts implicitly. Child processes do not.
  const noProxy = 'localhost,.localhost,127.0.0.1,::1'
  return {
    http_proxy: url,
    https_proxy: url,
    no_proxy: noProxy,
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    NO_PROXY: noProxy
  }
}
