// The core of the native Android app: the shared YouTube, library, platform and
// sync code without the Vue interface. The app draws its interface with Jetpack
// Compose (android/app/src/nativeUi) and runs this page out of view.
process.env.IS_CAPACITOR = 'true'
process.env.CAPACITOR_PLATFORM = 'android'
process.env.IS_NATIVE_CORE = 'true'

const path = require('path')
const { rspack } = require('@rspack/core')
const HtmlWebpackPlugin = require('html-webpack-plugin')
const [config, botGuardConfig] = require('./capacitor.config')
const { MIN_CHROME_VERSION } = require('./minimizers')
const PackLocalesPlugin = require('./PackLocalesPlugin')

const stubs = path.join(__dirname, '../../src/tvos/stubs')
const nativeCore = path.join(__dirname, '../../src/nativeCore')
const outputPath = config.output.path

/**
 * @param {{ request: string, contextInfo?: { issuer?: string }, context?: string }} resource
 * @param {string} folder of src/nativeCore with a module of the same name
 */
function replaceWith(resource, folder) {
  if (resource.context?.startsWith(nativeCore)) return
  resource.request = path.join(nativeCore, folder, `${path.basename(resource.request, '.js')}.js`)
}

config.name = 'nativeCore'
config.entry = { core: path.join(__dirname, '../../src/nativeCore/index.js') }
// The BotGuard script is built into the same folder at the same time.
config.output = { ...config.output, clean: { keep: /botGuardScript/ } }
config.module.rules = config.module.rules.filter(rule => !/css|vue/.test(String(rule.test)))
// The core evaluates the themes' colors for the app, see src/nativeCore/api/theme.js.
const themeStyles = [path.join(__dirname, '../../src/renderer/themes.css'), path.join(__dirname, '../../src/nativeCore/themeControls.css')]
config.module.rules.push(
  { test: /\.(s?css)$/, exclude: themeStyles, type: 'javascript/auto', loader: path.join(stubs, 'empty-loader.js') },
  {
    test: /\.css$/,
    include: themeStyles,
    type: 'asset/source',
    loader: 'builtin:lightningcss-loader',
    options: { targets: `chrome >= ${MIN_CHROME_VERSION}`, minify: true }
  },
  // Components whose logic the core runs without drawing them, see src/nativeCore/watch/headless.js.
  { test: /\.vue$/, resourceQuery: /headless/, type: 'javascript/auto', loader: path.join(__dirname, 'headlessVueLoader.js') }
)
config.plugins = config.plugins.filter(plugin => !['HtmlWebpackPlugin', 'CssExtractRspackPlugin', 'VueLoaderPlugin'].includes(plugin.constructor.name))
config.plugins.push(
  new HtmlWebpackPlugin({ filename: 'index.html', template: path.join(__dirname, '../../src/nativeCore/index.ejs') }),
  new rspack.DefinePlugin({ 'process.env.IS_NATIVE_CORE': true }),
  new PackLocalesPlugin(),
  // Shared helpers import the router for browser tabs, which the core never opens.
  new rspack.NormalModuleReplacementPlugin(/[\\/]renderer[\\/]router[\\/]index(\.js)?$/, path.join(stubs, 'component.js')),
  // The app owns its tabs, the media session, the browser and the share sheet, so these ask it.
  new rspack.NormalModuleReplacementPlugin(/[\\/](CapacitorTabService|TabNavigationService|TabMediaCoordinator)(\.js)?$/, resource => replaceWith(resource, 'tabs')),
  new rspack.NormalModuleReplacementPlugin(/[\\/]platform[\\/](externalLinks|share)(\.js)?$/, resource => replaceWith(resource, 'platform')),
  // The native player loads media itself, also what plays next, and keeps the seek histories.
  new rspack.NormalModuleReplacementPlugin(/[\\/]localFileProbe(\.js)?$/, resource => replaceWith(resource, 'media')),
  new rspack.NormalModuleReplacementPlugin(/[\\/](mediaPrefixCache|seekHistory)(\.js)?$/, resource => replaceWith(resource, 'watch')),
  new rspack.NormalModuleReplacementPlugin(/(?:composables|^\.)[\\/](?:usePhoneLayout|useScrollClamp|useWatchPageColumns)(\.js)?$/, resource => replaceWith(resource, 'composables')),
  new rspack.NormalModuleReplacementPlugin(/^shaka-player$/, path.join(__dirname, '../../src/nativeCore/stubs/shaka-player.js')),
  new rspack.NormalModuleReplacementPlugin(/\.vue$/, path.join(stubs, 'component.js'))
)
delete config.resolve.alias['shaka-player$']
config.resolve.alias['@opentubex/icons$'] = path.join(stubs, 'icons.js')
botGuardConfig.output.path = outputPath

module.exports = [config, botGuardConfig]
