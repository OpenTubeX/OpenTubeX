// The LG webOS TV app: the web app, the JS service that serves it on the TV,
// and the pages around it. `pnpm run webos:package` packages them.
process.env.IS_WEBOS = 'true'

const path = require('path')
const { rspack } = require('@rspack/core')
const webConfig = require('./web.config')

const source = path.join(__dirname, '../../src/webos')
const output = path.join(__dirname, '../../dist/webos')

webConfig.name = 'webos'
webConfig.output.clean = true

/** @type {import('@rspack/core').Configuration} */
const pagesConfig = {
  name: 'webosPages',
  // The web app's build empties its folder first.
  dependencies: [webConfig.name],
  entry: {
    'app/launcher': path.join(source, 'launcher.js'),
    'service/web/frame': path.join(source, 'frame.js'),
  },
  output: { path: output, filename: '[name].js' },
  target: ['web', 'es2022'],
  plugins: [
    new rspack.CopyRspackPlugin({
      patterns: [
        { from: path.join(source, 'index.html'), to: 'app' },
        { from: path.join(source, 'icon.png'), to: 'app' },
        { from: path.join(source, 'largeIcon.png'), to: 'app' },
        { from: path.join(source, 'frame.html'), to: 'service/web' },
      ]
    })
  ],
}

/** @type {import('@rspack/core').Configuration} */
const serviceConfig = {
  name: 'webosService',
  entry: path.join(source, 'service/service.js'),
  output: { path: path.join(output, 'service'), filename: 'service.js' },
  // webOS 25 and later run services in Node.js 20.
  target: 'node20',
  externals: { 'webos-service': 'commonjs webos-service' },
  node: { __dirname: false },
}

module.exports = [webConfig, pagesConfig, serviceConfig]
