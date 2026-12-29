import store from '../store/index'
import { offerGroupsForFollowed } from './addToGroupToast'
import { channelGroupPrompt, channelUnsubscribeConfirmation, confirmUnsubscription } from './contextMenuPrompts'
import { getPlatformFetch } from './platformFetch'
import { canonicalChannelAvatarUrl } from './playlist-bookmarks.js'
import { findFollowedChannel, followPlatformChannel, unfollowPlatformChannel } from './platformFeed'
import { isPlatformChannelHidden, setChannelTagHidden, setPlatformChannelHidden } from './hiddenPlatformChannels'
import { isPlatformEnabled } from './enabledPlatforms'
import { copyToClipboard, openExternalLink, showToast } from './utils'
import { getPlatform } from '../../platforms/index'
import { getPlatformChannelKey } from '../../platforms/routes'
import { removeTrackingParameters } from '../../trackingParameters'

export { channelUnsubscribeConfirmation }

/**
 * @param {HTMLAnchorElement} link
 * @param {string} [href] the link's address within the app, see `getAppLinkUrl`
 */
export function getChannelLinkDetails(link, href = link.href) {
  const appUrl = window.location.href.split('#')[0]
  const platformChannel = getPlatformChannelLinkDetails(link, href, appUrl)
  if (platformChannel) return platformChannel

  const prefix = `${appUrl}#/channel/`
  // Handles and custom names only have an ID once the channel page resolves them
  if (!href.startsWith(prefix) || new URLSearchParams(href.split('?')[1]).has('url')) return null

  const id = href.slice(prefix.length).match(/^[^/?#]+/)?.[0]
  if (!id) return null

  const name = link.dataset.tabTitle?.trim() ||
    link.getAttribute('title')?.trim() ||
    link.getAttribute('aria-label')?.trim() ||
    link.closest('.ft-list-channel, .author-div, .channel')?.querySelector('.h3Title, .channelName, .authorNameLink')?.textContent?.trim() ||
    link.textContent?.trim() ||
    id

  const image = link.querySelector('img:not(.retryImagePlaceholder)') ??
    link.closest('.ft-list-channel, .author-div, .channel, .profileRow')?.querySelector('img:not(.retryImagePlaceholder)')
  const thumbnail = image?.getAttribute('src') ||
    store.getters.getSubscribedChannelsById.get(id)?.thumbnail ||
    store.getters.getChannelThumbnail(id) || null

  return {
    id,
    name,
    thumbnail: canonicalChannelAvatarUrl(thumbnail)
  }
}

/**
 * @param {object} channel see `getChannelLinkDetails`
 * @param {(key: string, parameters?: object) => string} t
 * @param {{ copyLink?: boolean }} [options] `copyLink: false` leaves copying
 *   the address of a channel of another platform to the menu's link commands
 */
export function getChannelLinkMenuItems(channel, t, { copyLink = true } = {}) {
  if (channel.platform) return getPlatformChannelLinkMenuItems(channel, t, copyLink)

  const { id, name, thumbnail } = channel
  const hidden = store.getters.getChannelsHiddenNames.has(id)
  const pinned = store.getters.getPinnedChannels.some(channel => channel.id === id)

  const items = [{
    label: pinned ? t('User Playlists.Unpin from Navigation') : t('User Playlists.Pin to Navigation'),
    icon: ['fas', pinned ? 'thumbtack-slash' : 'thumbtack'],
    enabled: true,
    run: async () => {
      const saved = await store.dispatch('updatePinnedChannels', channels => [
        ...channels.filter(channel => channel.id !== id),
        ...pinned ? [] : [{ id, name, thumbnail }],
      ])
      if (!saved) {
        showToast({
          message: t('Channel.Failed to save subscription settings'),
          icon: ['fas', 'circle-exclamation']
        })
      }
    }
  }, {
    label: hidden ? t('Video.Unhide Channel') : t('Video.Hide Channel'),
    icon: hidden ? ['fas', 'user-check'] : ['fas', 'user-lock'],
    enabled: true,
    run: () => setChannelTagHidden({ name: id, preferredName: name }, !hidden, t)
  }]

  // Subscriptions are saved by channel ID only.
  if (!/^UC[\w-]{22}$/.test(id)) return items

  const subscribed = store.getters.getActiveSubscribedChannelIdSet.has(id)
  // The action applies to the profile the menu showed, even if it changes before the user confirms.
  const profileId = store.getters.getActiveProfile._id
  const getProfile = () => store.getters.getProfileList.find(profile => profile._id === profileId)
  // Like the confirmation of a subscription, only offered to those who use groups
  if (subscribed && store.getters.getSubscriptionGroupList.length > 0) {
    items.unshift({
      label: t('Subscription Groups.Add to Group'),
      icon: ['fas', 'layer-group'],
      enabled: true,
      run: () => { channelGroupPrompt.value = { channelIds: [id], description: name } }
    })
  }
  return [{
    label: subscribed ? t('Channel.Unsubscribe') : t('Channel.Subscribe'),
    icon: ['fas', subscribed ? 'user-minus' : 'user-plus'],
    enabled: true,
    run: async () => {
      if (!subscribed) {
        const profile = getProfile()
        if (profile) {
          const { subscribeToChannel } = await import('./channel-subscriptions')
          await subscribeToChannel(profile, { id, name, thumbnail }, t, { offerGroups: true })
        }
      } else if (await confirmUnsubscription(t('Channels.Unsubscribe Prompt', { channelName: name }))) {
        const profile = getProfile()
        if (profile) {
          const { unsubscribeFromChannel } = await import('./channel-subscriptions')
          await unsubscribeFromChannel(profile, id, t)
        }
      }
    }
  }, ...items]
}

/**
 * The channel of another platform that a link opens.
 * @param {HTMLAnchorElement} link
 * @param {string} href the link's address within the app
 * @param {string} appUrl
 */
function getPlatformChannelLinkDetails(link, href, appUrl) {
  const prefix = `${appUrl}#/external-channel?`
  if (!href.startsWith(prefix)) return null
  const query = new URLSearchParams(href.slice(prefix.length))
  const platform = getPlatform(query.get('platform'))
  const id = query.get('id')
  // Channels on platforms the user doesn't use can't be followed or pinned from here
  if (!platform || !id || !isPlatformEnabled(platform.id)) return null

  const name = link.dataset.tabTitle?.trim() ||
    link.closest('.ft-list-channel')?.querySelector('.h3Title')?.textContent?.trim() ||
    link.textContent?.trim() ||
    id
  const avatar = link.querySelector('img:not(.retryImagePlaceholder)')?.getAttribute('src') ||
    link.closest('.ft-list-channel')?.querySelector('img:not(.retryImagePlaceholder)')?.getAttribute('src') || null
  // Links to the channel's own site copy their address instead of the one the channel loads with
  return { platform: platform.id, id, name, avatar, url: href === link.href ? undefined : link.href }
}

/**
 * The pin of a channel of another platform, also when the link has another of
 * its IDs, like an address does.
 * @param {string} platformId
 * @param {string} id
 */
function findPinnedPlatformChannel(platformId, id) {
  const platform = getPlatform(platformId)
  return store.getters.getPinnedChannels.find(channel => channel.platform === platformId &&
    (channel.channelId === id || (channel.url && platform?.parseChannelUrl(channel.url) === id)))
}

/**
 * The details of a channel of another platform, from where the app has them or loaded.
 * @param {string} platformId
 * @param {string} id
 * @returns {Promise<{ platform: string, id: string, name: string, url: string, avatar?: string } | null>}
 */
async function loadPlatformChannel(platformId, id) {
  const followed = findFollowedChannel(platformId, id)
  if (followed) return followed
  return await getPlatform(platformId)?.getChannel(getPlatformFetch(platformId), id) ?? null
}

/**
 * Opens the page of a channel on its platform's website.
 * @param {string} platformId
 * @param {string} id
 * @param {(key: string) => string} t
 */
export async function openPlatformChannelWebsite(platformId, id, t) {
  let url
  try {
    url = await getPlatformChannelUrl(platformId, id)
  } catch (error) {
    showChannelLoadError(error, t)
    return
  }
  if (url) {
    openExternalLink(removeTrackingParameters(url))
  } else {
    showChannelNotFound(t)
  }
}

/**
 * The address of a channel's page, which only the platform knows for channels
 * that are neither followed nor pinned.
 * @param {string} platformId
 * @param {string} id
 */
async function getPlatformChannelUrl(platformId, id) {
  return (findFollowedChannel(platformId, id) ?? findPinnedPlatformChannel(platformId, id))?.url ?? (await loadPlatformChannel(platformId, id))?.url
}

/** @param {(key: string) => string} t */
function showChannelNotFound(t) {
  showToast({ message: t('Subscriptions.Platforms.Channel Not Found'), icon: ['fas', 'circle-exclamation'] })
}

/**
 * @param {unknown} error
 * @param {(key: string) => string} t
 */
function showChannelLoadError(error, t) {
  console.error('Failed to load the channel', error)
  showToast({ message: t('Subscriptions.Platforms.Channel Could Not Be Loaded'), icon: ['fas', 'circle-exclamation'] })
}

/**
 * @param {{ platform: string, id: string, name: string, avatar?: string | null, url?: string }} channel
 * @param {(key: string, parameters?: object) => string} t
 * @param {boolean} copyLink
 */
function getPlatformChannelLinkMenuItems({ platform, id, name, avatar, url: linkUrl }, t, copyLink) {
  const followed = findFollowedChannel(platform, id)
  const pinned = findPinnedPlatformChannel(platform, id)
  // A link can name the channel by another of its IDs, like a SoundCloud username.
  const hiddenId = [id, followed?.id, pinned?.channelId].find(candidate => candidate && isPlatformChannelHidden(platform, candidate))
  const hidden = hiddenId !== undefined

  const items = [{
    label: followed ? t('Subscriptions.Platforms.Unfollow') : t('Subscriptions.Platforms.Follow'),
    icon: ['fas', followed ? 'user-minus' : 'user-plus'],
    enabled: true,
    run: async () => {
      try {
        if (followed) {
          if (await confirmUnsubscription(t('Channels.Unsubscribe Prompt', { channelName: followed.name }))) {
            await unfollowPlatformChannel(followed)
          }
        } else {
          const result = await followPlatformChannel(platform, id)
          if (result === null) showChannelNotFound(t)
          else if (result.followed) offerGroupsForFollowed(getPlatformChannelKey(result.channel), result.channel.name, t)
        }
      } catch (error) {
        showChannelLoadError(error, t)
      }
    }
  }, {
    label: pinned ? t('User Playlists.Unpin from Navigation') : t('User Playlists.Pin to Navigation'),
    icon: ['fas', pinned ? 'thumbtack-slash' : 'thumbtack'],
    enabled: true,
    run: async () => {
      let pin = null
      if (!pinned) {
        try {
          const channel = await loadPlatformChannel(platform, id)
          if (!channel) {
            showChannelNotFound(t)
            return
          }
          // Keyed by platform, as IDs of different platforms can be the same
          pin = {
            id: getPlatformChannelKey(channel),
            platform,
            channelId: channel.id,
            name: channel.name,
            thumbnail: channel.avatar ?? null,
            url: channel.url
          }
        } catch (error) {
          showChannelLoadError(error, t)
          return
        }
      }
      const removedId = pinned?.id ?? pin.id
      const saved = await store.dispatch('updatePinnedChannels', channels => [
        ...channels.filter(channel => channel.id !== removedId),
        ...pin ? [pin] : [],
      ])
      if (!saved) showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
    }
  }, {
    // Like on YouTube channels, the channel filter hides the channel from lists
    label: hidden ? t('Video.Unhide Channel') : t('Video.Hide Channel'),
    icon: hidden ? ['fas', 'user-check'] : ['fas', 'user-lock'],
    enabled: true,
    run: async () => {
      if (hidden) {
        await setPlatformChannelHidden({ platform, id: hiddenId, name }, false, t)
        return
      }
      // Results name the channel by the ID it loads with.
      let channel
      try {
        channel = await loadPlatformChannel(platform, id)
      } catch (error) {
        showChannelLoadError(error, t)
        return
      }
      if (!channel) {
        showChannelNotFound(t)
        return
      }
      await setPlatformChannelHidden({ platform, id: channel.id, name: channel.name, avatar: channel.avatar ?? avatar ?? pinned?.thumbnail }, true, t)
    }
  }]
  if (!copyLink) return items

  items.push({
    label: t('Share.Copy Link'),
    icon: ['fas', 'link'],
    enabled: true,
    run: async () => {
      let url
      try {
        url = linkUrl ?? await getPlatformChannelUrl(platform, id)
      } catch (error) {
        showChannelLoadError(error, t)
        return
      }
      if (url) {
        copyToClipboard(removeTrackingParameters(url))
      } else {
        showChannelNotFound(t)
      }
    }
  })
  return items
}
