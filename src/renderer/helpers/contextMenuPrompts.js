import { shallowRef } from 'vue'

/**
 * The unsubscribe confirmation that App shows for channel menus.
 * @type {import('vue').ShallowRef<{ channelName: string, resolve: (confirmed: boolean) => void } | null>}
 */
export const channelUnsubscribeConfirmation = shallowRef(null)

/**
 * The download prompt that App shows for video link menus.
 * @type {import('vue').ShallowRef<{ videoId: string, title: string, thumbnail: string | null } | null>}
 */
export const videoLinkDownloadPrompt = shallowRef(null)
