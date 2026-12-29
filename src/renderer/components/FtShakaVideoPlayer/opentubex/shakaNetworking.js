import shaka from 'shaka-player'

import { registerPluginOnce } from '../../../helpers/capacitorPlugins'
import { withoutNetworkRecovery } from '../../../helpers/networkRecovery'
import { createIOSMediaTransport } from '../../../helpers/player/iosMediaTransport'
import { createCachedMediaTransport } from '../../../helpers/player/mediaPrefixCache'

// Registers how every player loads manifests and segments. This runs once, when
// the first player's module loads.

// Shaka keeps the window.fetch it finds when it loads, which is the network
// recovery wrapper because Shaka loads with the Watch view. That wrapper's
// per-origin queue would hold manifests and segments behind unrelated failed
// requests. Shaka retries, times out and resumes after reconnecting itself.
const fetchPlugin = (...args) => withoutNetworkRecovery(() => shaka.net.HttpFetchPlugin.parse(...args))
const baseHttpsPlugin = process.env.IS_IOS
  ? createIOSMediaTransport(shaka, registerPluginOnce('SabrHttp'), fetchPlugin)
  : fetchPlugin
const { PluginPriority } = shaka.net.NetworkingEngine
shaka.net.NetworkingEngine.registerScheme('http', fetchPlugin, PluginPriority.APPLICATION, true)
shaka.net.NetworkingEngine.registerScheme('https',
  createCachedMediaTransport(shaka, baseHttpsPlugin),
  PluginPriority.APPLICATION, true)
if (process.env.IS_IOS) {
  shaka.net.NetworkingEngine.registerScheme('capacitor', fetchPlugin, PluginPriority.APPLICATION, true)
}
