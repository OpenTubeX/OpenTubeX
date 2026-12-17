import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../../src/renderer/views/Watch/videoInfoLoad.js', import.meta.url), 'utf8')
// The module's imports need a browser, so the tests that reach them provide their own
const body = source
  .replace(/^import [\s\S]*?from '[^']+'\n/gm, '')
  .replace(/^export const videoInfoLoadMethods =/m, 'const videoInfoLoadMethods =')

/**
 * The methods that end the watch view's video loads, for the views that tests build.
 * @param {object} [globals] the imports and browser globals the tested paths use
 */
export function loadVideoInfoLoadMethods(globals = {}) {
  return vm.runInNewContext(`${body}\nvideoInfoLoadMethods`, {
    console,
    process,
    supportsYtDlp: false,
    usesInvidiousApi: backend => backend === 'invidious' || backend === 'yattee',
    getPlayabilitySubreason: () => undefined,
    showApiErrorToast() {},
    showInvidiousFallbackToast() {},
    ...globals,
  })
}
