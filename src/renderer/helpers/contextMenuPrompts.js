import { shallowRef } from 'vue'

/**
 * The unsubscribe confirmation that App shows for channel menus.
 * @type {import('vue').ShallowRef<{ channelName: string, resolve: (confirmed: boolean) => void } | null>}
 */
export const channelUnsubscribeConfirmation = shallowRef(null)

/**
 * The download prompt that App shows for video link menus, and for links to
 * media from other sites by its address.
 * @type {import('vue').ShallowRef<{ videoId?: string, externalUrl?: string, title: string, thumbnail: string | null } | null>}
 */
export const videoLinkDownloadPrompt = shallowRef(null)

/**
 * The subscription group picker that App shows for channel menus and the
 * toast that confirms a subscription.
 * @type {import('vue').ShallowRef<{ channelId: string, channelName: string } | null>}
 */
export const channelGroupPrompt = shallowRef(null)
