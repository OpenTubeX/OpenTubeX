const { createHash } = require('node:crypto')
const { compileScript, parse } = require('vue/compiler-sfc')

/**
 * Compiles only the script of a Vue component. The native core runs the logic
 * of a few components without drawing them (src/nativeCore/watch/headless.js),
 * so their templates and styles stay out of its bundle. Without an inlined
 * template, `setup` returns every binding of the script.
 * @this {import('@rspack/core').LoaderContext}
 * @param {string} source
 */
module.exports = function (source) {
  const { descriptor, errors } = parse(source, { filename: this.resourcePath, sourceMap: false })
  if (errors.length > 0) throw errors[0]
  const id = createHash('sha256').update(this.resourcePath).digest('hex').slice(0, 8)
  return compileScript(descriptor, { id, inlineTemplate: false, sourceMap: false }).content
}
