// @ts-check
// The watch queue, the subscribed channels, and the questions that shared code asks.
import store from '../../renderer/store/index'
import { moveItemToRenderedOrder } from '../../orderedItems'
import { channelGroupPrompt, channelUnsubscribeConfirmation, videoLinkDownloadPrompt } from '../../renderer/helpers/contextMenuPrompts'
import { removeRssFeeds } from '../../renderer/helpers/rssFeedActions'
import { queueItemListData } from '../../renderer/helpers/videoBadge'
import { openPage, openSheet } from '../actions/effects.js'
import { answerFileRequest, fileRequest } from '../files.js'
import { refreshChannelThumbnail } from '../format/channelThumbnail.js'
import { formatEntry } from '../format/items.js'
import { t } from '../format/text.js'
import { createList, findEntry, listInfo } from '../lists.js'
import { definePage } from '../pages/registry.js'
import { createSubscribedChannels } from '../pages/subscribedChannels.js'

const QUEUE_LIST = 'queue'

/** @param {string} queueItemId @param {number} offset */
function moveInQueue(queueItemId, offset) {
  const items = store.getters.getWatchQueue
  const index = items.findIndex((/** @type {any} */ item) => item.queueItemId === queueItemId)
  const target = items[index + offset]
  if (index !== -1 && target) store.commit('moveVideoInWatchQueue', { queueItemId, targetQueueItemId: target.queueItemId, after: offset > 0 })
}

const queue = definePage({
  name: 'queue',
  keepIdle: false,
  identity: () => null,
  create() {
    const items = () => store.getters.getWatchQueue
    const list = createList(QUEUE_LIST, {
      items: () => items().map(queueItemListData),
      filter: false,
      key: item => String(item.queueItemId),
      context: {
        page: 'other',
        rowMenu(item) {
          const index = items().findIndex((/** @type {any} */ entry) => entry.queueItemId === item.queueItemId)
          return [
            { label: t('User Playlists.Move Video Up'), icon: ['fas', 'arrow-up'], enabled: index > 0, run: () => moveInQueue(item.queueItemId, -1) },
            { label: t('User Playlists.Move Video Down'), icon: ['fas', 'arrow-down'], enabled: index < items().length - 1, run: () => moveInQueue(item.queueItemId, 1) },
            { label: t('Video.Remove Video from Queue'), icon: ['fas', 'trash'], run: () => store.commit('removeVideoFromWatchQueue', item.queueItemId) },
          ]
        },
      },
    })
    return {
      state: () => ({
        count: t('Video.Queue Video Count', { count: items().length }, items().length),
        nextTitle: items()[0]?.title ?? null,
        // Playlists don't keep media of downloads and other sites that has no YouTube video.
        canSave: !store.getters.getHidePlaylists && items().some((/** @type {any} */ item) => item.route?.path !== '/external-media'),
        list: listInfo(list),
      }),
    }
  },
})

const channels = definePage({ name: 'channels', identity: () => null, create: createSubscribedChannels })

/** @typedef {{ page: string }} PageInput */

/** @type {WeakMap<object, number>} */
const promptIds = new WeakMap()
let lastPromptId = 0

/** Tells an answer to a prompt from one to the prompt that it replaced. @param {object} prompt */
function promptId(prompt) {
  const id = promptIds.get(prompt) ?? ++lastPromptId
  promptIds.set(prompt, id)
  return id
}

/** @param {object | null} prompt @param {number} id */
const isPrompt = (prompt, id) => prompt !== null && promptId(prompt) === id

export const librarySlices = {
  /** Input: `{ page }` */
  'queue.page': queue.slice,
  /** Input: `{ page, platform?, query?, inactiveFor? }` */
  'channels.page': channels.slice,
  /**
   * A question or sheet that shared code asks for. `prompt.answer` ends it. The
   * shell announces the prompts for playlists, see `STORE_OVERLAYS` in api/shell.js.
   */
  'prompt.current': () => {
    if (fileRequest.value) return { kind: 'files', ...fileRequest.value }
    if (channelUnsubscribeConfirmation.value) {
      return { kind: 'confirm', id: promptId(channelUnsubscribeConfirmation.value), title: t('Channel.Unsubscribe'), message: channelUnsubscribeConfirmation.value.message, confirm: t('Yes'), cancel: t('No') }
    }
    if (channelGroupPrompt.value) {
      const { channelIds, description } = channelGroupPrompt.value
      return { kind: 'groups', id: promptId(channelGroupPrompt.value), channelIds, title: description }
    }
    if (videoLinkDownloadPrompt.value) {
      const { videoId, externalUrl, title, thumbnail } = videoLinkDownloadPrompt.value
      return { kind: 'download', id: promptId(videoLinkDownloadPrompt.value), videoId, externalUrl, title, thumbnail }
    }
    return null
  },
}

export const libraryApi = {
  /** Takes the entry off the queue and opens it. @param {{ key: string }} input */
  'queue.play': ({ key }) => {
    const found = findEntry({ list: QUEUE_LIST, key })
    if (!found) return null
    const item = formatEntry(found.data, found.context, { key, index: found.index, count: found.count })
    store.commit('removeVideoFromWatchQueue', found.data.queueItemId)
    store.commit('setPlayedQueueVideo', found.data)
    return openPage(item?.route, { title: item?.title, thumbnail: item?.thumbnail ?? null })
  },
  /** @param {{ key: string, order: string[] }} input `order` holds the loaded rows after the move */
  'queue.move': ({ key, order }) => {
    const items = store.getters.getWatchQueue
    const moved = moveItemToRenderedOrder(items, (/** @type {any} */ item) => String(item.queueItemId), key, order)
    const to = moved.findIndex((/** @type {any} */ item) => String(item.queueItemId) === key)
    if (moved === items || to === -1) return
    const target = to > 0 ? moved[to - 1] : moved[1]
    store.commit('moveVideoInWatchQueue', { queueItemId: moved[to].queueItemId, targetQueueItemId: target.queueItemId, after: to > 0 })
  },
  'queue.clear': () => store.commit('clearWatchQueue'),
  /** Offers the playlists for everything in the queue. */
  'queue.save': () => openSheet('addToPlaylists', { queue: true }),

  /** @param {PageInput & { query: string }} input */
  'channels.search': input => channels.get(input).setQuery(input.query),
  /** @param {PageInput & { platform: string }} input */
  'channels.selectPlatform': input => channels.get(input).selectPlatform(input.platform),
  /** @param {{ value: string }} input */
  'channels.sort': ({ value }) => store.dispatch('updateSubscribedChannelsSortBy', value),
  /** @param {PageInput & { days: number }} input */
  'channels.setInactiveFor': input => channels.get(input).setInactiveFor(input.days),
  /** @param {PageInput & { list: boolean }} input */
  'channels.setView': input => channels.get(input).setView(input.list),
  /** Follows the channel or feed at the address in the search field. @param {PageInput} input */
  'channels.add': input => channels.get(input).add(),
  /** @param {PageInput & { key: string, order: string[] }} input */
  'channels.move': input => channels.get(input).move(input.key, input.order),
  /** @param {PageInput & { keys: string[], selected: boolean }} input */
  'channels.select': input => channels.get(input).select(input.keys, input.selected),
  /** @param {PageInput} input */
  'channels.toggleAll': input => channels.get(input).toggleAll(),
  /** @param {PageInput} input */
  'channels.clearSelection': input => channels.get(input).clearSelection(),
  /** @param {PageInput} input */
  'channels.unsubscribeSelected': input => channels.get(input).unsubscribeSelected(),
  /** Stops following RSS feeds, after asking when the setting says so. @param {{ urls: string[] }} input */
  'channels.removeFeeds': ({ urls }) => removeRssFeeds(new Set(urls), t),
  /** Loads an avatar again whose saved address failed. @param {{ id: string }} input */
  'channels.thumbnailFailed': ({ id }) => refreshChannelThumbnail(id),

  /**
   * Ends the prompt that `prompt.current` shows. Files are answered with what
   * the user picked, and none when they canceled.
   * An answer to a prompt that another one replaced does nothing.
   * @param {{ kind: string, id: number, confirmed?: boolean, files?: import('../files.js').PickedFile[] }} input
   */
  'prompt.answer': ({ kind, id, confirmed = false, files = [] }) => {
    switch (kind) {
      case 'files':
        answerFileRequest(id, files)
        break
      case 'confirm': {
        const question = channelUnsubscribeConfirmation.value
        if (question === null || !isPrompt(question, id)) return
        channelUnsubscribeConfirmation.value = null
        question.resolve(confirmed)
        break
      }
      case 'groups':
        if (isPrompt(channelGroupPrompt.value, id)) channelGroupPrompt.value = null
        break
      case 'download':
        if (isPrompt(videoLinkDownloadPrompt.value, id)) videoLinkDownloadPrompt.value = null
        break
    }
  },
}
