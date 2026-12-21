import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

async function readPlatformModule(name) {
  const source = await readFile(new URL(`../../src/renderer/platform/${name}.js`, import.meta.url), 'utf8')
  return source.replace(/^import .*\n/gm, '').replace(/^export /gm, '')
}

const filesSource = await readPlatformModule('files')
const foldersSource = await readPlatformModule('folders')

/**
 * Evaluates src/renderer/platform/files.js with the given globals, such as
 * `process`, `window`, `document` and `saveAndroidFile`.
 * @param {object} globals
 * @returns {object} the `files` object
 */
export function loadPlatformFiles(globals) {
  return vm.runInNewContext(`${filesSource}\nfiles`, globals)
}

/**
 * Evaluates src/renderer/platform/folders.js with the given globals, such as
 * `process`, `window`, `store` and `chooseAndroidDirectory`.
 * @param {object} globals
 * @returns {object} the `folders` object
 */
export function loadPlatformFolders(globals) {
  return vm.runInNewContext(`${foldersSource}\nfolders`, {
    defaultUpdaterId: settingId => `update${settingId[0].toUpperCase()}${settingId.slice(1)}`,
    ...globals,
  })
}
