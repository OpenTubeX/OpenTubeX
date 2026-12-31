// @ts-check
// Following a channel by the address of its page, on YouTube or another site.
import store from '../../renderer/store/index'
import { getPlatformChannelKey } from '../../platforms/routes.js'
import { isYouTubeHostname } from '../../youTubeHostname.js'
import { offerGroupsForFollowed } from '../../renderer/helpers/addToGroupToast'
import { isProfileSubscribed, subscribeToChannel } from '../../renderer/helpers/channel-subscriptions'
import { checkYoutubeChannelId, loadChannelSummary } from '../../renderer/helpers/channels'
import { enabledPlatforms, findEnabledPlatformChannel } from '../../renderer/helpers/enabledPlatforms'
import { followPlatformChannel, PlatformChannelInputError } from '../../renderer/helpers/platformFeed'
import { locale, t } from '../format/text.js'
import { showError } from './toasts.js'

/** Channel names never start like this. @param {string} text */
export const isAddress = text => /^https?:\/\//i.test(text.trim())

/**
 * Lists platforms by name, like "Twitch and SoundCloud".
 * @param {string[]} names @param {'conjunction' | 'disjunction'} type
 */
export function platformNames(names, type) {
  return new Intl.ListFormat([locale(), 'en'], { type }).format(names)
}

/**
 * The channel at a YouTube address, or at one of an Invidious server. Other
 * sites can have pages at the paths of YouTube's channel names, so their
 * addresses only count with a channel ID.
 * @param {string} address
 * @returns {Promise<{ channelId: string, url: string } | null>}
 */
async function findYouTubeChannel(address) {
  if (!URL.canParse(address)) return null
  const info = await store.dispatch('getYoutubeUrlInfo', address)
  if (info.urlType !== 'channel') return null
  return isYouTubeHostname(new URL(address).hostname) || checkYoutubeChannelId(info.channelId) ? info : null
}

/**
 * @param {{ _id: string, separate?: boolean }} submitted the profile that showed when the address was sent
 * @param {{ channelId: string, url: string }} address
 * @returns {Promise<{ platform: string, followed: boolean } | null | undefined>} null without a channel at
 *   the address, undefined when the subscription was not saved, which told the user why
 */
async function subscribe(submitted, { channelId, url }) {
  const backend = { preference: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback }
  const channel = await loadChannelSummary(channelId, url, backend, AbortSignal.timeout(30_000))
  if (channel === null) return null
  const profile = store.getters.getProfileList.find((/** @type {any} */ entry) => entry._id === submitted._id)
  // An imported profile can reuse a deleted one's ID, but not whether it shares its subscriptions.
  if (profile === undefined || (profile.separate === true) !== (submitted.separate === true)) return undefined
  if (isProfileSubscribed(profile, channel.id)) return { platform: 'youtube', followed: false }
  if (!await subscribeToChannel(profile, channel, t, { offerGroups: true })) return undefined
  return { platform: 'youtube', followed: true }
}

/**
 * Follows the channel at an address, and tells the user when it can't.
 * @param {string} address
 * @returns {Promise<string | null>} the platform of the channel that is followed now
 */
export async function followByAddress(address) {
  const { _id, separate } = store.getters.getActiveProfile
  try {
    const platformChannel = findEnabledPlatformChannel(address.trim(), undefined)
    let result
    if (platformChannel) {
      const followed = await followPlatformChannel(platformChannel.platform, platformChannel.id)
      result = followed && { platform: followed.channel.platform, followed: followed.followed }
      if (followed?.followed) offerGroupsForFollowed(getPlatformChannelKey(followed.channel), followed.channel.name, t)
    } else {
      const channel = await findYouTubeChannel(address.trim())
      if (channel === null) throw new PlatformChannelInputError('Not the address of a channel')
      result = await subscribe({ _id, separate }, channel)
    }
    if (result === undefined) return null
    if (result?.followed) return result.platform
    showError(result === null ? t('Subscriptions.Platforms.Channel Not Found') : t('Subscriptions.Platforms.Channel Already Followed'))
  } catch (error) {
    if (error instanceof PlatformChannelInputError) {
      const names = ['YouTube', ...enabledPlatforms.value.map(platform => platform.name)]
      showError(t('Subscriptions.Platforms.Invalid Channel On Platforms', { platforms: platformNames(names, 'disjunction') }))
    } else {
      console.error('Failed to follow the channel', error)
      showError(t('Subscriptions.Platforms.Channel Could Not Be Loaded'))
    }
  }
  return null
}
