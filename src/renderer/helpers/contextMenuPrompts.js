import { shallowRef } from 'vue'

import store from '../store/index'

/**
 * The unsubscribe confirmation that App shows for channel menus, the follow
 * buttons of other platforms' channels and RSS feeds.
 * @type {import('vue').ShallowRef<{ message: string, resolve: (confirmed: boolean) => void } | null>}
 */
export const channelUnsubscribeConfirmation = shallowRef(null)

/**
 * Asks before unsubscribing when the setting for it is on, like the subscribe
 * button of YouTube channels.
 * @param {string} message
 * @returns {Promise<boolean>} whether to unsubscribe
 */
export function confirmUnsubscription(message) {
  if (!store.getters.getUnsubscriptionPopupStatus) return Promise.resolve(true)
  // A newer confirmation replaces an unanswered one
  channelUnsubscribeConfirmation.value?.resolve(false)
  return new Promise((resolve) => {
    channelUnsubscribeConfirmation.value = { message, resolve }
  })
}

/**
 * The download prompt that App shows for video link menus, and for links to
 * media from other sites by its address.
 * @type {import('vue').ShallowRef<{ videoId?: string, externalUrl?: string, title: string, thumbnail: string | null } | null>}
 */
export const videoLinkDownloadPrompt = shallowRef(null)

/**
 * The subscription group picker that App shows for channel menus and the
 * toast that confirms a subscription. `channelIds` are keys as in the groups.
 * @type {import('vue').ShallowRef<{ channelIds: string[], description: string } | null>}
 */
export const channelGroupPrompt = shallowRef(null)
