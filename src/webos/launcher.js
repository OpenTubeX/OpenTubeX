// The installed app's start page. webOS opens it from file://, where the
// browser refuses the private file system that holds the library. So the
// service serves the web app to this TV, and this page opens it.
import { callService } from './serviceBus.js'

const START_TIMEOUT_MS = 20000
const BACK = 461

// webOS leaves Back to the app (disableBackHistoryAPI in _scripts/webos/package.mjs).
addEventListener('keydown', event => {
  if (event.keyCode === BACK) window.webOSSystem.platformBack()
})

function fail(reason) {
  clearTimeout(timeout)
  document.body.textContent = `OpenTubeX could not start: ${reason}`
}
const timeout = setTimeout(() => fail('its service did not answer.'), START_TIMEOUT_MS)

window.startCall = callService('start', {}, answer => {
  if (answer.returnValue !== true) {
    fail(answer.errorText)
    return
  }
  clearTimeout(timeout)
  // Keeps this page out of the history, so Back never returns to it.
  location.replace(answer.url)
})
