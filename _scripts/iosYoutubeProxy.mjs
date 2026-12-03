// Starts the E2E tests' YouTube proxy router for the iOS simulator tests and
// prints its port. It sends the bot-checked YouTube hosts through the proxy
// given as host:port and everything else directly, and runs until stopped.
import { startYoutubeProxyRouter } from '../e2e/helpers/youtubeProxy.mjs'

const server = await startYoutubeProxyRouter(process.argv[2])
console.log(server.address().port)
