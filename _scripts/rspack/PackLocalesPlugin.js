const PLUGIN_NAME = 'PackLocalesPlugin'
const SOURCE = 'static/locales/en-US.json'

const isGroup = value => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The messages in the order of the en-US ones, with 0 for missing ones.
 * @param {object} messages
 * @param {object} source the en-US messages at the same path
 * @returns {any[]}
 */
function pack(messages, source) {
  const values = Object.entries(source).map(([key, sourceValue]) => {
    const value = messages[key]
    if (value === undefined || isGroup(value) !== isGroup(sourceValue)) return 0
    return isGroup(value) ? pack(value, sourceValue) : value
  })
  while (values.at(-1) === 0) values.pop()
  return values
}

/**
 * Leaves the keys out of every locale but en-US. They are English text and
 * repeat in each file, where they take a third of the compressed size.
 * `unpackMessages` in src/renderer/i18n and Translations.kt read the files.
 */
class PackLocalesPlugin {
  /** @param {import('@rspack/core').Compiler} compiler */
  apply(compiler) {
    const { Compilation, sources } = compiler.rspack
    compiler.hooks.thisCompilation.tap(PLUGIN_NAME, compilation => {
      // ProcessLocalesPlugin adds the files in the stage before.
      compilation.hooks.processAssets.tap({ name: PLUGIN_NAME, stage: Compilation.PROCESS_ASSETS_STAGE_PRE_PROCESS }, assets => {
        const read = name => JSON.parse(assets[name].source().toString())
        const source = read(SOURCE)
        for (const name of Object.keys(assets)) {
          if (name === SOURCE || !/^static\/locales\/(?:ai\/)?[^/]+\.json$/.test(name)) continue
          compilation.updateAsset(name, new sources.RawSource(JSON.stringify(pack(read(name), source))))
        }
      })
    })
  }
}

module.exports = PackLocalesPlugin
