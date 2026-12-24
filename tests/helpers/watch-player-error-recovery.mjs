import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import * as playbackRecovery from '../../src/renderer/views/Watch/playbackRecovery.js'

const source = readFileSync(new URL('../../src/renderer/views/Watch/playerErrorRecovery.js', import.meta.url), 'utf8')
// The module's other imports need a browser, so the tests that reach them provide their own
const body = source
  .replace(/^import [\s\S]*?from '[^']+'\n/gm, '')
  .replace(/^export const playerErrorRecoveryMethods =/m, 'const playerErrorRecoveryMethods =')

/**
 * The watch view's player error recovery methods, for the views that tests build.
 * @param {object} [globals] the imports and browser globals the tested paths use
 */
export function loadPlayerErrorRecoveryMethods(globals = {}) {
  return vm.runInNewContext(`${body}\nplayerErrorRecoveryMethods`, { ...playbackRecovery, ...globals })
}
