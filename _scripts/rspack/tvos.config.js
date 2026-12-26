// The core of the Apple TV app: the shared YouTube, data and sync code, without
// the Vue interface, in one script for the app's JSContext. tvOS has no WebKit,
// so the app draws its interface natively and calls into this core.
process.env.IS_CAPACITOR = 'true'
process.env.CAPACITOR_PLATFORM = 'ios'

const path = require('path')
const { rspack } = require('@rspack/core')
const config = require('./web.config')

const stubs = path.join(__dirname, '../../src/tvos/stubs')

config.name = 'tvos'
config.entry = {
  core: [
    path.join(__dirname, '../../src/tvos/runtime/index.js'),
    path.join(__dirname, '../../src/tvos/core.js'),
  ],
}
config.output = {
  // Test builds go elsewhere, so they never reach the app.
  path: process.env.TVOS_CORE_OUTPUT ??
    path.join(__dirname, process.env.TVOS_CORE_TESTING === '1' ? '../../dist/tvos-testing' : '../../dist/tvos'),
  filename: '[name].js',
  // JSContext evaluates one script and cannot load chunks or workers.
  asyncChunks: false,
  chunkLoading: false,
  workerChunkLoading: false,
  publicPath: '',
  clean: true,
}
config.optimization = {
  ...config.optimization,
  splitChunks: false,
  runtimeChunk: false,
  // TVOS_CORE_DEBUG=1 keeps the core readable for debugging in the harness.
  ...(process.env.TVOS_CORE_DEBUG ? { minimize: false } : {}),
}
config.devtool = false
config.module.rules = config.module.rules.filter(rule => !String(rule.test).includes('css'))
config.module.rules.push({ test: /\.(s?css)$/, type: 'javascript/auto', loader: path.join(stubs, 'empty-loader.js') })
config.plugins = config.plugins.filter(plugin => {
  const name = plugin.constructor.name
  return name !== 'HtmlWebpackPlugin' && name !== 'CopyRspackPlugin' && name !== 'CssExtractRspackPlugin' &&
    name !== 'VueLoaderPlugin' && name !== 'RelativeImportMetaUrlPlugin'
})
config.plugins.push(
  new rspack.DefinePlugin({
    'process.env.IS_TVOS': true,
    // TVOS_CORE_TESTING=1 adds the API that tests pair two cores with.
    'process.env.TVOS_CORE_TESTING': process.env.TVOS_CORE_TESTING === '1',
  }),
  // The data files that shared code fetches, such as the Invidious instances.
  // The locales come from the locale plugins.
  new rspack.CopyRspackPlugin({
    patterns: [{
      from: path.join(__dirname, '../../static'),
      to: 'static',
      globOptions: { dot: false, ignore: ['**/locales/**', '**/pwabuilder-sw.js', '**/dashFiles/**', '**/storyboards/**', '**/manifest.json'] },
    }],
  }),
  // The interface modules that shared helpers import for a few functions the
  // core never calls.
  new rspack.NormalModuleReplacementPlugin(/[\\/]renderer[\\/]router[\\/]index(\.js)?$/, path.join(stubs, 'component.js')),
  new rspack.NormalModuleReplacementPlugin(/^shaka-player$/, path.join(stubs, 'shaka-player.js')),
  new rspack.NormalModuleReplacementPlugin(/\.vue$/, path.join(stubs, 'component.js')),
  // JavaScriptCore has no workers.
  new rspack.NormalModuleReplacementPlugin(/[\\/]background-job-platform(\.js)?$/, path.join(__dirname, '../../src/tvos/platform/background-job-platform.js')),
  new rspack.NormalModuleReplacementPlugin(/[\\/]player-script-evaluator(\.js)?$/, path.join(__dirname, '../../src/tvos/platform/player-script-evaluator.js')),
  new rspack.NormalModuleReplacementPlugin(/[\\/]androidStorage(\.js)?$/, resource => {
    if (resource.context.replaceAll('\\', '/').endsWith('/src/datastores')) {
      resource.request = path.join(stubs, 'legacyStorage.js')
    }
  })
)
delete config.resolve.alias['shaka-player$']
config.resolve.alias['@opentubex/icons$'] = path.join(stubs, 'icons.js')
config.resolve.alias['@capacitor/core$'] = path.join(stubs, 'capacitor-core.js')

module.exports = config
