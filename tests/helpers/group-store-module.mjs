import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

import { applyMemberChanges, normalizeIds, sortGroupsByName } from '../../src/renderer/helpers/groups.js'

const read = path => readFile(new URL(`../../src/renderer/store/modules/${path}`, import.meta.url), 'utf8')
const withoutImports = source => source
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
  .replace(/^export (?=function)/gm, '')
  .replace(/^export default /m, 'globalThis.storeModule = ')

/**
 * A groups store module, such as `subscription-groups.js`, with its helpers
 * from `context`.
 * @param {string} file
 * @param {Record<string, unknown>} context
 */
export async function loadGroupStoreModule(file, context) {
  const source = `${withoutImports(await read('group-module.js'))}\n${withoutImports(await read(file))}`
  const sandbox = vm.createContext({
    applyMemberChanges,
    normalizeIds,
    sortGroupsByName,
    crypto,
    console,
    Intl,
    i18n: { global: { locale: { value: 'en' } } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ...context,
  })
  vm.runInContext(source, sandbox)
  return sandbox.storeModule
}
