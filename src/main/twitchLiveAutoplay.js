// @ts-check
import { readJsonState } from './readJsonState.js'
import { writeFileAtomic } from './writeFileAtomic.js'

/**
 * @typedef {import('../twitchFollows.js').TwitchFeedItem} TwitchFeedItem
 * @typedef {{ id: string, login: string }} AutoplayChannel
 * @typedef {{ login: string, streamId: string, tabId: string }} AutoplayedStream
 * @typedef {'playing' | 'shown' | 'redundant' | 'unloaded' | 'closed'} AutoplayTabState
 *   `shown`: the user opened the tab, which made it theirs. `redundant`: the
 *   stream plays in another tab the user opened. `unloaded`: the app unloaded
 *   the tab, such as after the renderer crashed, so it plays no more.
 * @typedef {{
 *   open: (login: string, streamId: string) => Promise<string | null>,
 *   getState: (tabId: string, streamId: string) => AutoplayTabState,
 *   close: (tabId: string) => Promise<void> | void
 * }} AutoplayTabs `open` resolves with the ID of the background tab that plays the stream
 */

/**
 * @param {unknown} value
 */
function hasDismissedStreams(value) {
  const dismissed = /** @type {{ dismissed?: unknown } | null | undefined} */ (value)?.dismissed
  return typeof dismissed === 'object' && dismissed !== null && !Array.isArray(dismissed)
}

/**
 * Plays the live streams of the Twitch channels the user chose in background
 * tabs while the app runs, so that the Twitch account keeps its watch streaks
 * and earns channel points. The streams really play, as Twitch counts only
 * watched streams. A tab closes once its stream ended or the user opened the
 * stream in another tab, and becomes the user's once they open it. A stream
 * whose tab the user closed or opened doesn't play again, also after a restart.
 * @param {{ file: string, tabs: AutoplayTabs }} options
 */
export function createTwitchLiveAutoplay({ file, tabs }) {
  /** @type {Map<string, AutoplayedStream>} The streams that play, by channel */
  const playing = new Map()
  /** @type {Set<string>} */
  let channelIds = new Set()
  /** @type {Record<string, string> | null} The stream of each channel that shouldn't play again */
  let dismissed = null
  let dismissedChanged = false
  /** Updates run one after another, so a stream never opens twice. */
  let queue = Promise.resolve()

  async function loadDismissed() {
    if (dismissed) return dismissed
    const saved = /** @type {{ dismissed: Record<string, string> } | undefined} */ (
      await readJsonState(file, 'Twitch live autoplay state', hasDismissedStreams))
    dismissed = { ...saved?.dismissed }
    return dismissed
  }

  /**
   * @param {string} channelId
   * @param {string} streamId
   */
  function dismiss(channelId, streamId) {
    if (!dismissed || dismissed[channelId] === streamId) return
    dismissed[channelId] = streamId
    dismissedChanged = true
  }

  /**
   * Forgets the streams whose tab the user closed or opened, and closes the
   * tabs of streams that shouldn't play anymore.
   * @param {(channelId: string, streamId: string) => boolean} keepsPlaying
   */
  async function reconcile(keepsPlaying) {
    for (const [channelId, stream] of [...playing]) {
      const state = tabs.getState(stream.tabId, stream.streamId)
      if (state === 'unloaded') {
        // A new tab plays the stream again
        playing.delete(channelId)
        await tabs.close(stream.tabId)
      } else if (state !== 'playing') {
        playing.delete(channelId)
        dismiss(channelId, stream.streamId)
        if (state === 'redundant') await tabs.close(stream.tabId)
      } else if (!keepsPlaying(channelId, stream.streamId)) {
        playing.delete(channelId)
        await tabs.close(stream.tabId)
      }
    }
  }

  async function saveDismissed() {
    if (!dismissedChanged) return
    dismissedChanged = false
    try {
      await writeFileAtomic(file, JSON.stringify({ dismissed }), { mode: 0o600 })
    } catch (error) {
      dismissedChanged = true
      throw error
    }
  }

  /**
   * @param {() => Promise<void>} task
   */
  function enqueue(task) {
    const run = queue.then(task)
    queue = run.catch(error => console.error('Failed to play the live Twitch streams', error))
    return run
  }

  return {
    /**
     * Stops the streams of the channels the user no longer chose right away,
     * as the checks may stop with them.
     * @param {AutoplayChannel[]} channels
     */
    setChannels(channels) {
      channelIds = new Set(channels.map(channel => channel.id))
      return enqueue(async () => {
        await loadDismissed()
        await reconcile(channelId => channelIds.has(channelId))
        await saveDismissed()
      })
    },

    /**
     * Plays the new streams of the chosen channels, and closes the tabs of
     * those that ended, after a check for live streams.
     * @param {TwitchFeedItem[]} live the live streams of the followed channels
     * @param {AutoplayChannel[]} channels the channels whose streams play
     */
    update(live, channels) {
      channelIds = new Set(channels.map(channel => channel.id))
      return enqueue(async () => {
        const state = await loadDismissed()
        /** @type {Map<string, { login: string, streamId: string }>} */
        const streams = new Map()
        for (const stream of live) {
          const channel = channels.find(({ id }) => id === stream.channelId)
          // The feed also lists the streams of channels they stream together with
          if (channel && channelIds.has(channel.id)) streams.set(channel.id, { login: channel.login, streamId: stream.id })
        }
        await reconcile((channelId, streamId) => streams.get(channelId)?.streamId === streamId)
        // A closed stream may play again once the channel streams anew
        for (const channelId of Object.keys(state)) {
          if (streams.get(channelId)?.streamId !== state[channelId]) {
            delete state[channelId]
            dismissedChanged = true
          }
        }
        for (const [channelId, { login, streamId }] of streams) {
          if (playing.has(channelId) || state[channelId] === streamId) continue
          const tabId = await tabs.open(login, streamId)
          // The user may have stopped choosing the channel meanwhile
          if (tabId && !channelIds.has(channelId)) await tabs.close(tabId)
          else if (tabId) playing.set(channelId, { login, streamId, tabId })
        }
        await saveDismissed()
      })
    },

    /**
     * The background tab that plays the stream of a channel, such as for its
     * notification, which then shows that tab instead of opening another.
     * @param {string} login
     * @returns {string | null}
     */
    findTab(login) {
      for (const stream of playing.values()) {
        if (stream.login === login && tabs.getState(stream.tabId, stream.streamId) === 'playing') return stream.tabId
      }
      return null
    }
  }
}
