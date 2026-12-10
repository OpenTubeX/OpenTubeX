// Starts the E2E tests' YouTube proxy router for the iOS simulator tests and
// prints its port. It sends the bot-checked YouTube hosts through the proxy
// given as host:port and everything else directly, and runs until stopped.
// With a file as the second argument, it appends a JSON line per closed tunnel
// to it (see TunnelReport), which shows when playback through the proxy stalls.
import { appendFileSync } from 'node:fs'

import { startYoutubeProxyRouter } from '../../e2e/helpers/youtubeProxy.mjs'

const [upstream, reportFile] = process.argv.slice(2)
const server = await startYoutubeProxyRouter(upstream, reportFile
  ? report => appendFileSync(reportFile, `${JSON.stringify(report)}\n`)
  : undefined)
console.log(server.address().port)
