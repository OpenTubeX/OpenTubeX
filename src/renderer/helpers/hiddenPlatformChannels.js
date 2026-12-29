import store from '../store/index'
import { showToast } from './utils'
import { findPlatformMetadata, getPlatformChannelKey, getPlatformChannelRoute } from '../../platforms/routes'

/**
 * The channel filter's name of a channel of another platform. It is keyed by
 * platform, as IDs of different platforms can be the same, and in lower case
 * where the platform finds channels regardless of case.
 * @param {{ platform: string, id: string }} channel
 */
export function getHiddenPlatformChannelName({ platform, id }) {
  return getPlatformChannelKey({ platform, id: findPlatformMetadata(platform)?.caseInsensitiveIds ? id.toLowerCase() : id })
}

/**
 * The channel filter's entry of a channel of another platform. It is keyed by
 * platform, as IDs of different platforms can be the same, and its icon links
 * to the channel's page.
 * @param {{ platform: string, id: string, name: string, avatar?: string | null }} channel
 */
export function getHiddenPlatformChannelTag({ platform, id, name, avatar }) {
  const { path, query } = getPlatformChannelRoute(platform, id)
  return {
    name: getHiddenPlatformChannelName({ platform, id }),
    preferredName: name,
    icon: avatar ?? '',
    iconHref: `${path}?${new URLSearchParams(query)}`,
  }
}

/**
 * Whether the channel filter lists the channel of another platform
 * @param {string} platform
 * @param {string} id
 */
export function isPlatformChannelHidden(platform, id) {
  return store.getters.getChannelsHiddenNames.has(getHiddenPlatformChannelName({ platform, id }))
}

/**
 * Adds the channel of another platform to the channel filter, or removes it,
 * like the Hide Channel action of YouTube videos.
 * @param {{ platform: string, id: string, name: string, avatar?: string | null }} channel
 * @param {boolean} hidden
 * @param {(key: string, parameters?: object) => string} t
 */
export function setPlatformChannelHidden(channel, hidden, t) {
  return setChannelTagHidden(getHiddenPlatformChannelTag(channel), hidden, t)
}

/**
 * Adds an entry to the channel filter, or removes it
 * @param {{ name: string, preferredName: string }} tag named by the channel ID, or see `getHiddenPlatformChannelName`
 * @param {boolean} hidden
 * @param {(key: string, parameters?: object) => string} t
 */
export async function setChannelTagHidden(tag, hidden, t) {
  // Edit the saved list, which sync or another window may have changed.
  const saved = await store.dispatch('updateChannelsHidden', saved => {
    const others = JSON.parse(saved).filter(entry => (typeof entry === 'string' ? entry : entry?.name) !== tag.name)
    return JSON.stringify(hidden ? [...others, tag] : others)
  })
  if (!saved) {
    showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  const channel = tag.preferredName
  showToast({
    message: hidden ? t('Channel Hidden', { channel }) : t('Channel Unhidden', { channel }),
    icon: hidden ? ['fas', 'eye-slash'] : ['fas', 'eye']
  })
}
