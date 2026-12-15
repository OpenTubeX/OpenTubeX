import { app } from 'electron'
import path from 'path'

import { isPortableBuild } from './applicationDataPaths'

/**
 * Removes the app's protocol from a link.
 * @param {string} arg
 */
function baseUrl(arg) {
  let newArg = arg.replace(/^(?:opentubex|freetube):\/\//, '')
  // add support for authority free url
    .replace(/^(?:opentubex|freetube):/, '')

  // fix for Qt URL, like `opentubex://https//www.youtube.com/watch?v=...`
  // For details see https://github.com/FreeTubeApp/FreeTube/pull/3119
  if (newArg.startsWith('https') && newArg.charAt(5) !== ':') {
    newArg = 'https:' + newArg.substring(5)
  }
  return newArg
}

/**
 * The web link that a command line argument or `opentubex://` link opens.
 * @param {string} arg
 * @returns {string | null}
 */
export function getNormalizedLinkArg(arg) {
  if (typeof arg !== 'string' || arg.trim().length === 0 || arg.startsWith('-')) {
    return null
  }

  const url = baseUrl(arg.trim())
  const parsed = URL.parse(url)

  if (parsed?.protocol === 'http:' || parsed?.protocol === 'https:') {
    return url
  }

  return null
}

/**
 * The last web link among the command line arguments, so that only web links
 * may open, not internal app routes.
 * @param {string[]} argv
 * @returns {string | null}
 */
export function getLinkUrl(argv) {
  for (let i = argv.length - 1; i > 0; i--) {
    const url = getNormalizedLinkArg(argv[i])
    if (url) {
      return url
    }
  }

  return null
}

let protocolClientRegistered = false

/**
 * Makes the app open `opentubex://` links. Registering asks the desktop and
 * blocks this process until it has answered, so it waits until the first
 * window has shown its content.
 */
export function registerProtocolClient() {
  if (protocolClientRegistered || isPortableBuild()) return
  protocolClientRegistered = true

  // See: https://stackoverflow.com/questions/45570589/electron-protocol-handler-not-working-on-windows
  // remove so we can register each time as we run the app.
  app.removeAsDefaultProtocolClient('opentubex')

  // If we are running a non-packaged version of the app && on windows
  if (process.env.NODE_ENV === 'development' && process.platform === 'win32') {
    // Set the path of electron.exe and your app.
    // These two additional parameters are only available on windows.
    app.setAsDefaultProtocolClient('opentubex', process.execPath, [path.resolve(process.argv[1])])
  } else {
    app.setAsDefaultProtocolClient('opentubex')
  }
}
