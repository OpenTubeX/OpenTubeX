// @ts-check
// The page for media of another site, see watch/WatchSession.js: the same
// commands and reports connect it with the native player.
import { effectScope, watch } from 'vue'
import { WatchSession } from '../watch/WatchSession.js'
import { playbackActions } from './mediaActions.js'
import { createMediaPage } from './mediaPage.js'
import { mediaSource } from './mediaSource.js'
import { mediaPlayerInfo, mediaState, mediaTimeline, mediaVideo } from './mediaView.js'

const PATH = '/external-media'

/** @typedef {Record<string, any>} MediaPage the bindings of ExternalMedia.vue, whose refs read as their values */

export class MediaSession extends WatchSession {
  /** @type {MediaPage | null} */
  #page = null
  #scope = effectScope(true)

  /** What replaces the Watch page's actions and views. */
  actions = playbackActions
  views = {
    state: () => mediaState(this),
    video: () => mediaVideo(this),
    player: () => this.vm.value && mediaPlayerInfo(this),
    media: () => this.vm.value && mediaTimeline(this.vm.value),
  }

  /** @param {string} fullPath */
  shows(fullPath) { return fullPath === PATH || fullPath.startsWith(`${PATH}?`) }

  /** @param {import('../watch/watchPage.js').PageHost} host */
  createPage(host) {
    return createMediaPage({ ...host, getSource: mediaSource }, page => { this.#page = page })
  }

  getController() { return this.#page }

  start() {
    super.start()
    const page = /** @type {MediaPage} */ (this.#page)
    // The app has a sheet for what the WebView interface shows as a part of its page.
    this.#scope.run(() => watch(() => page.showDownloadPrompt, asked => {
      if (!asked) return
      page.showDownloadPrompt = false
      this.notify('customizeDownload', { externalUrl: page.mediaUrl, title: page.info?.title || page.mediaUrl, thumbnail: page.thumbnail || undefined, mediaInfo: page.info })
    }))
    return this
  }

  downloadMenu() { return this.#page?.downloadMenuItems ?? [] }

  /** Saves the position and the watch time, and waits until they are written. */
  async flush() {
    await this.vm.value?.savePositionBeforeAppExit()
  }

  async close() {
    this.#scope.stop()
    await super.close()
  }
}
