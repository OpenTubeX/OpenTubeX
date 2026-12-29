import { watch } from 'vue'

import { saveIndexedTab } from '../../helpers/channelIndex'
import { channelIndexItemId } from '../../../channelIndex'

/**
 * Saves the lists that a channel page loads to the channel index. Each
 * continuation saves only its new items after the last saved one, which
 * places them in the tab.
 * @param {object} options
 * @param {() => string} options.channelId
 * @param {() => boolean} options.enabled false while the page shows saved data or must not save
 * @param {{
 *   tab: string,
 *   list: import('vue').Ref<Record<string, any>[]>,
 *   continuation: import('vue').Ref<unknown>,
 *   order?: () => 'newest' | 'oldest' | 'other',
 * }[]} options.tabs
 */
export function useChannelTabIndexing({ channelId, enabled, tabs }) {
  for (const { tab, list, continuation, order = () => 'newest' } of tabs) {
    /** @type {{ channelId: string, order: string, count: number, lastId: string | null } | null} */
    let saved = null

    // Turning saving on saves the lists already loaded
    watch([list, continuation, enabled], ([items, next, isEnabled]) => {
      const id = channelId()
      if (!isEnabled || items.length === 0) {
        saved = null
        return
      }
      const listOrder = order()
      const complete = next == null || next === ''
      const continues = saved !== null && saved.channelId === id && saved.order === listOrder &&
        items.length > saved.count && channelIndexItemId(items[saved.count - 1]) === saved.lastId

      // The last saved item comes along to place the new ones after it
      const fromStart = !continues || complete || listOrder !== 'newest'
      saveIndexedTab(id, tab, fromStart ? items : items.slice(saved.count - 1), { order: listOrder, complete, fromStart })
      saved = { channelId: id, order: listOrder, count: items.length, lastId: channelIndexItemId(items.at(-1)) }
    })
  }
}
