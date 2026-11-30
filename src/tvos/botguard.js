// @ts-check
// Runs YouTube's BotGuard program in its own JSContext, apart from the core and
// the library, like the desktop app's hidden window and the iOS app's WebView.
// The app loads this script into a new context for every attestation.
import generatePoToken from '../botGuardScript.js'

const global = /** @type {any} */ (globalThis)

global.OpenTubeXBotGuard = {
  /**
   * @param {string} videoId
   * @param {string} context JSON
   * @param {string} initialAttestationData JSON
   * @param {string} ytConfig JSON
   * @returns {Promise<{ token: string, validForSeconds: number }>}
   */
  async generate(videoId, context, initialAttestationData, ytConfig) {
    const token = await generatePoToken(videoId, JSON.parse(context), JSON.parse(initialAttestationData), JSON.parse(ytConfig))
    return { token, validForSeconds: global.ftPoTokenValidForSecs }
  },
  /** @param {string} videoId */
  async mint(videoId) {
    return await global.ftMintPoToken(videoId)
  },
}
