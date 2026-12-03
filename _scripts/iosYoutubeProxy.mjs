// Starts the E2E tests' YouTube proxy router for the iOS simulator tests and
// prints its port. It sends the bot-checked YouTube hosts through the proxy
// given as host:port and everything else directly, and runs until stopped.
//
// With a second host:port, it reaches that proxy through this HTTP proxy, such
// as the one tailscaled serves in userspace networking mode. Tailscale's kernel
// mode would change how the Mac routes the simulator's local DLNA discovery.
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { startYoutubeProxyRouter } from '../e2e/helpers/youtubeProxy.mjs'

const [upstream, via] = process.argv.slice(2)

/** @param {string} value host:port */
function splitHostPort(value) {
  const separator = value.lastIndexOf(':')
  return { host: value.slice(0, separator), port: Number(value.slice(separator + 1)) }
}

/**
 * Listens on a loopback port and tunnels each connection to `target` through
 * the HTTP proxy at `proxy`.
 * @param {string} target host:port
 * @param {string} proxy host:port
 */
async function startTunnel(target, proxy) {
  const { host, port } = splitHostPort(proxy)
  const server = createServer(client => {
    const tunnel = connect(port, host, () => {
      tunnel.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`)
    })
    client.pause()
    client.on('error', () => tunnel.destroy())
    tunnel.on('error', () => client.destroy())
    tunnel.on('close', () => client.destroy())
    let response = Buffer.alloc(0)
    tunnel.on('data', function readResponse(chunk) {
      response = Buffer.concat([response, chunk])
      const end = response.indexOf('\r\n\r\n')
      if (end === -1) return
      tunnel.off('data', readResponse)
      if (!/^HTTP\/1\.[01] 200/.test(response.toString('latin1', 0, end))) {
        tunnel.destroy()
        return
      }
      client.write(response.subarray(end + 4))
      client.pipe(tunnel)
      tunnel.pipe(client)
      client.resume()
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `127.0.0.1:${server.address().port}`
}

const server = await startYoutubeProxyRouter(via ? await startTunnel(upstream, via) : upstream)
console.log(server.address().port)
