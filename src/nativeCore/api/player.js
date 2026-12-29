// @ts-check
// What the native player keeps for a tab or channel, besides the streams and
// the page that src/nativeCore/watch runs.
import { Capacitor } from '@capacitor/core'
import { getSavedChannelPreference } from '../../renderer/helpers/channel-preferences'
import store from '../../renderer/store/index'

/** @typedef {{ tabId: string, videoId?: string }} TabInput */

/** The mutation that keeps each option of a tab. */
const MUTATIONS = {
  musicMode: 'setTabMusicMode',
  lightsOff: 'setTabLightsOff',
  hideVideo: 'setTabHideVideo',
  mirrored: 'setTabMirrorVideo',
  rotation: 'setTabVideoRotation',
  zoom: 'setTabVideoZoom',
  mono: 'setTabMonoAudio',
  skipSilence: 'setTabSkipSilence',
}

export const playerApi = {
  /**
   * Changes how the videos of a tab play, until the tab closes. Mirroring and
   * rotation end with the video.
   * @param {TabInput & { option: keyof typeof MUTATIONS, value: boolean | number }} input
   */
  'player.setOption': ({ tabId, videoId = '', option, value }) => {
    if (!Object.hasOwn(MUTATIONS, option)) throw new Error(`The player has no option ${option}`)
    store.commit(MUTATIONS[option], { tabId, videoId, value })
  },
  /**
   * The name of a screenshot, by the pattern of the settings.
   * @param {{ videoId: string, seconds: number }} input
   * @returns {Promise<string>}
   */
  'player.screenshotName': ({ videoId, seconds }) => store.dispatch('parseScreenshotCustomFileName', { date: new Date(), playerTime: seconds, videoId }),
  /**
   * A picture as JPEG XL in Base64, which Android has no encoder for.
   * @param {{ path: string, quality: number }} input the file of the picture in another format
   */
  'player.encodeJxl': async ({ path, quality }) => {
    const [{ encodeJxl }, { bytesToBase64 }, response] = await Promise.all([
      import('../../renderer/helpers/jxl-encoder'), import('../../renderer/helpers/sync-server-protocol'), fetch(Capacitor.convertFileSrc(path)),
    ])
    const image = await createImageBitmap(await response.blob())
    const context = /** @type {OffscreenCanvasRenderingContext2D} */ (new OffscreenCanvas(image.width, image.height).getContext('2d'))
    context.drawImage(image, 0, 0)
    const picture = await encodeJxl(context.getImageData(0, 0, image.width, image.height), quality)
    return bytesToBase64(new Uint8Array(await picture.arrayBuffer()))
  },
}

/** @type {Record<string, (input: any) => unknown>} */
export const playerSlices = {
  /** @param {TabInput} input */
  'player.options': ({ tabId, videoId = '' }) => {
    const { getters } = store
    // Without the setting that shows its control, an option has no effect either, as nothing could turn it off.
    return {
      musicMode: getters.getTabMusicMode(tabId),
      lightsOff: getters.getTabLightsOff(tabId),
      hideVideo: getters.getShowHideVideoToggle && getters.getTabHideVideo(tabId),
      mirrored: getters.getShowMirrorVideoToggle && getters.getTabMirrorVideo(tabId, videoId) === true,
      rotation: getters.getShowRotateVideoMenu ? getters.getTabVideoRotation(tabId, videoId) : 0,
      zoom: getters.getEnableVideoZoom ? getters.getTabVideoZoom(tabId) : 1,
      mono: getters.getShowMonoAudioToggle && getters.getTabMonoAudio(tabId),
      skipSilence: getters.getTabSkipSilence(tabId),
    }
  },
  /** The speed that videos of a channel start with, null without one. @param {{ channelId: string }} input */
  'player.channelSpeed': ({ channelId }) => {
    const saved = channelId === '' ? null : getSavedChannelPreference(store, channelId, 'playbackSpeed')
    return typeof saved === 'number' ? saved : null
  },
}
