const path = require('path')
const fs = require('fs/promises')
const { rspack } = require('@rspack/core')
const getMinimizers = require('./minimizers')
const ProcessBoundaryPlugin = require('./ProcessBoundaryPlugin')
const getPersistentCache = require('./persistentCache')

const isDevMode = process.env.NODE_ENV === 'development'

/** @type {import('@rspack/core').Configuration} */
const config = {
  name: 'main',
  mode: process.env.NODE_ENV,
  devtool: isDevMode ? 'eval-cheap-module-source-map' : false,
  ...getPersistentCache(isDevMode),
  entry: {
    main: path.join(__dirname, '../../src/main/index.js'),
    subscriptionBackgroundWorker: path.join(__dirname, '../../src/main/subscriptionBackgroundWorker.js'),
    sqliteNodeWorker: path.join(__dirname, '../../src/datastores/sqliteNodeWorker.js'),
    backupArchiveWorker: path.join(__dirname, '../../src/main/backupArchiveWorker.js'),
  },
  module: {
    rules: [
      {
        include: require.resolve('dbus-native/lib/address.js'),
        resolve: {
          alias: {
            // Electron uses Node sockets; Bun's optional FFI loader cannot be bundled.
            './transport-bun$': path.join(__dirname, '../../src/main/dbusNodeTransport.js')
          }
        }
      },
      {
        // Native addon paths are resolved at runtime. Dependencies such as
        // font-list still need Rspack to follow their static createRequire calls.
        include: [
          path.join(__dirname, '../../src/main/desktopShare.js'),
          path.join(__dirname, '../../src/main/pictureInPictureBounds.js')
        ],
        parser: { createRequire: false },
      },
    ],
    parser: {
      // Rspack leaves createRequire calls to the runtime by default, see the rule above
      javascript: { createRequire: true }
    },
    generator: {
      json: {
        JSONParse: false
      }
    }
  },
  resolve: {
    alias: {
      // electron-context-menu only needs mime-db for its "save as" feature.
      // As we only activate the save image and save as image features,
      // we can remove all other mimetypes, as they will never get used.
      // Which results in quite a significant reduction in file size.
      //
      // Only the extensions field is needed, see: https://github.com/kevva/ext-list/blob/v2.2.2/index.js
      'mime-db$': path.join(__dirname, 'image-extensions-only-mime-db.json')
    }
  },
  // Rspack only minimizes production builds, so having this here is fine
  optimization: {
    minimizer: getMinimizers({ json: true })
  },
  node: {
    __dirname: isDevMode,
    __filename: isDevMode
  },
  plugins: [
    new ProcessBoundaryPlugin(),
    {
      apply(compiler) {
        const directory = path.join(__dirname, '../go/cast-sender')
        let preparedInputs = null
        let inputs = []
        const prepare = async () => {
          const { getCastSenderInputs } = await import('../go/castSender.mjs')
          inputs = (await getCastSenderInputs()).map(file => path.join(__dirname, '../..', file))
          const signature = (await Promise.all(inputs.map(async file => {
            const stat = await fs.stat(file)
            return `${file}:${stat.size}:${stat.mtimeMs}`
          }))).join('|')
          if (signature === preparedInputs) return
          const { prepareCastSender } = await import(`../go/castSender.mjs?${encodeURIComponent(signature)}`)
          await prepareCastSender(compiler.options.output.path)
          preparedInputs = signature
        }
        compiler.hooks.afterCompile.tap('CastSender', compilation => {
          for (const file of inputs) compilation.fileDependencies.add(file)
          compilation.contextDependencies.add(directory)
        })
        compiler.hooks.beforeRun.tapPromise('CastSender', prepare)
        compiler.hooks.watchRun.tapPromise('CastSender', prepare)
      }
    },
    new rspack.CopyRspackPlugin({
      patterns: [{
        // yt-dlp looks for post-processor plugins in <plugin dir>/<package>/yt_dlp_plugins/postprocessor
        from: path.join(__dirname, '../../src/ytDlpPlugins/opentubex_caption_translation.py'),
        to: 'ytDlpPlugins/opentubex/yt_dlp_plugins/postprocessor/opentubex_caption_translation.py',
        toType: 'file'
      }]
    }),
    new rspack.DefinePlugin({
      // Do not bake process.platform here. Cross-compiling (e.g. macOS
      // builds on Linux) would otherwise hardcode the build host OS and
      // download the wrong managed yt-dlp/ffmpeg binaries at runtime.
      'process.env.IS_ELECTRON_MAIN': true,
      'process.env.SUPPORTS_LOCAL_API': true
    })
  ],
  output: {
    filename: '[name].js',
    // The renderer build writes its numbered chunks to the same directory,
    // often at the same time, so keep the main process's chunks apart.
    chunkFilename: 'main.[id].js',
    library: { type: 'commonjs2' },
    path: path.join(__dirname, '../../dist'),
  },
  target: 'electron-main',
}

if (!isDevMode) {
  // Ship one youtubei module for the renderer and the headless feed process.
  // Its web adapter uses standard fetch/crypto globals, available in both.
  config.entry.youtubei = {
    import: 'youtubei.js/web',
    library: { name: 'OpenTubeXYouTube', type: 'umd' }
  }
  config.output.globalObject = 'globalThis'
  // youtubei's dependencies must also use browser exports: fflate's Node
  // adapter eagerly requires worker_threads, which a renderer cannot load.
  config.module.rules.push({
    test: /node_modules[\\/]youtubei\.js[\\/]/,
    resolve: { conditionNames: ['browser', 'import', 'default'] }
  })
  config.externals = [({ request }, callback) => {
    callback(null, request === 'youtubei.js' ? 'commonjs ./youtubei.js' : undefined)
  }]
  config.plugins.push(
    new rspack.CopyRspackPlugin({
      patterns: [
        {
          from: path.join(__dirname, '../../static'),
          to: 'static',
          globOptions: {
            dot: true,
            ignore: ['**/.*', '**/locales/**', '**/pwabuilder-sw.js', '**/manifest.json', '**/dashFiles/**', '**/storyboards/**'],
          },
        },
        {
          from: path.join(path.dirname(require.resolve('font-list')), 'libs/darwin/fontlist'),
          to: 'fontlist',
          toType: 'file'
        },
      ]
    })
  )
}

module.exports = config
