// @ts-check
// Interprets youtubei.js player code in a separate JSContext of the app, which
// has no host objects, network access or app data. Replaces
// src/renderer/helpers/api/player-script-evaluator.js.
import { native } from '../runtime/native.js'

// The constructor's worker factory goes unused; the app evaluates natively.
export class PlayerScriptEvaluator {
  /**
   * @param {string} code a function body, including its final return statement
   * @returns {Promise<unknown>}
   */
  async evaluate(code) {
    if (typeof code !== 'string') throw new TypeError('Player code must be a string')
    if (code.length > 4 * 1024 * 1024) throw new Error('Player code is too large')
    const result = native.evaluateIsolated(`(function () {\n${code}\n})()`)
    return result === undefined || result === 'undefined' ? undefined : JSON.parse(result)
  }

  prewarm() {}
}
