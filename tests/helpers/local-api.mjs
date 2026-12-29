import { readFileSync } from 'node:fs'
import * as youtubei from 'youtubei.js'

import * as feedMetadata from '../../src/renderer/helpers/feed-metadata.js'
import { loadModule } from './load-module.mjs'

const path = 'src/renderer/helpers/api/local.js'
const file = new URL(`../../${path}`, import.meta.url)
// Node can't import these, which the store and the translations are part of
const NOT_IN_NODE = /\/(?:store\/index|i18n\/index|channel-preferences|utils)(?:\.js)?$/

/**
 * What the local API's module imports. All tests share these modules, so that
 * loading one more copy of the module itself takes little time.
 * @type {Record<string, object>}
 */
const modules = { 'youtubei.js': youtubei, 'src/renderer/helpers/utils.js': feedMetadata }
for (const [, specifier] of readFileSync(file, 'utf8').matchAll(/ from '(\.[^']+)'/g)) {
  if (NOT_IN_NODE.test(specifier)) continue
  const url = new URL(specifier.replace(/(?:\.js)?$/, '.js'), file).href
  modules[url.slice(url.indexOf('/src/') + 1)] = await import(url)
}

/**
 * Loads `helpers/api/local.js`, whose functions a test can call whether they
 * are exported or not.
 * @param {Record<string, any>} [stand] replaces, by name, its functions,
 *   variables, imports, and globals
 */
export function loadLocalApi(stand) {
  return loadModule(path, stand, { shallow: true, modules })
}
