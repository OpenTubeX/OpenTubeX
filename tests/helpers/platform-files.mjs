import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const url = new URL('../../src/renderer/platform/files.js', import.meta.url)
// Older sources keep the file pickers in helpers/utils.js.
const source = existsSync(url)
  ? (await readFile(url, 'utf8')).replace(/^import .*\n/gm, '').replace(/^export /gm, '')
    // The module names what it imports like the globals, so they get other names.
      .replace("import('../store/index')", 'Promise.resolve({ default: storeGlobal })')
      .replace("import('../store/modules/settings')", 'Promise.resolve({ defaultUpdaterId: updaterIdGlobal })')
  : null

export const hasPlatformFiles = source !== null

/**
 * Evaluates src/renderer/platform/files.js with the given globals, such as
 * `process`, `window`, `document`, `saveAndroidFile`, `chooseAndroidDirectory`
 * and `store`.
 * @param {object} globals
 * @returns {object | undefined} the `files` object, or `undefined` for older sources
 */
export function loadPlatformFiles(globals) {
  if (source === null) return undefined
  return vm.runInNewContext(`${source}\nfiles`, {
    updaterIdGlobal: settingId => `update${settingId[0].toUpperCase()}${settingId.slice(1)}`,
    ...globals,
    storeGlobal: globals.store,
  })
}
