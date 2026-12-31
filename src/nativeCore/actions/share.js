// @ts-check
// The links that the share menus offer.
import store from '../../renderer/store/index'
import { usesInvidiousInstance } from '../../apiBackends'
import { removeTrackingParameters } from '../../trackingParameters'
import { appendTimestamp, getInvidiousVideoUrl, getYoutubeVideoShareUrl } from '../../renderer/helpers/share'
import { t } from '../format/text.js'

/**
 * `shared` is what sharing and copying use, which can be shorter than the
 * address that opens. `copied` is the message once it is in the clipboard.
 * @typedef {{ embed: boolean, shared: string, opened: string, copied: string | null }} ShareLink
 */

/** @param {string} shared @param {string} opened @param {string | null} copied @param {boolean} [embed] @returns {ShareLink} */
const link = (shared, opened, copied, embed = false) => ({ embed, shared, opened, copied })

/** @param {'video' | 'channel' | 'playlist' | 'post'} type @param {string} id @param {string} playlistId */
function youTubeLinks(type, id, playlistId) {
  const copied = t('Share.YouTube URL copied to clipboard')
  const embedCopied = t('Share.YouTube Embed URL copied to clipboard')
  switch (type) {
    case 'channel':
    case 'post': {
      const url = `https://www.youtube.com/${type}/${id}`
      return [link(url, url, copied)]
    }
    case 'playlist': {
      const url = `https://youtube.com/playlist?list=${id}`
      const embed = `https://www.youtube-nocookie.com/embed/videoseries?list=${id}`
      return [link(url, url, copied), link(embed, embed, embedCopied, true)]
    }
    default: {
      const embed = `https://www.youtube-nocookie.com/embed/${id}`
      return [
        link(getYoutubeVideoShareUrl(id, playlistId), `https://www.youtube.com/watch?v=${id}${playlistId ? `&list=${playlistId}` : ''}`, copied),
        link(embed, embed, embedCopied, true),
      ]
    }
  }
}

/** @param {'video' | 'channel' | 'playlist' | 'post'} type @param {string} id @param {string} playlistId */
function invidiousLinks(type, id, playlistId) {
  const instance = store.getters.getCurrentInvidiousInstanceUrl
  const copied = t('Share.Invidious URL copied to clipboard')
  const url = type === 'video'
    ? getInvidiousVideoUrl(instance, id, playlistId)
    : type === 'playlist' ? `${instance}/playlist?list=${id}` : `${instance}/${type}/${id}`
  if (type === 'channel' || type === 'post') return [link(url, url, copied)]
  const embed = type === 'playlist' ? `${instance}/embed/videoseries?list=${id}` : `${instance}/embed/${id}`
  return [link(url, url, copied), link(embed, embed, t('Share.Invidious Embed URL copied to clipboard'), true)]
}

/** @param {string} type */
function shareTitle(type) {
  switch (type) {
    case 'channel': return t('Share.Share Channel')
    case 'playlist': return t('Share.Share Playlist')
    case 'post': return t('Share.Share Post')
    default: return t('Share.Share Video')
  }
}

export const shareApi = {
  /**
   * The share menu of a page. Videos of a public playlist share it as well.
   * @param {{ type?: 'video' | 'channel' | 'playlist' | 'post', id?: string, playlistId?: string, externalUrl?: string }} input
   *   `externalUrl` shares the page of another site instead
   */
  'share.links': ({ type = 'video', id = '', playlistId = '', externalUrl = '' }) => {
    if (externalUrl) {
      const url = removeTrackingParameters(externalUrl)
      return {
        title: shareTitle(type),
        canIncludeTimestamp: type === 'video',
        sections: [{ kind: 'external', label: URL.canParse(externalUrl) ? new URL(externalUrl).hostname : '', links: [link(url, url, null)] }],
      }
    }
    // Only the user has their own playlists.
    const sharedPlaylist = playlistId && store.getters.getPlaylist(playlistId) == null ? playlistId : ''
    return {
      title: shareTitle(type),
      canIncludeTimestamp: type === 'video',
      sections: [
        { kind: 'youtube', label: 'YouTube', links: youTubeLinks(type, id, sharedPlaylist) },
        ...(usesInvidiousInstance(store.getters.getBackendPreference, store.getters.getBackendFallback)
          ? [{ kind: 'invidious', label: 'Invidious', links: invidiousLinks(type, id, sharedPlaylist) }]
          : []),
      ],
    }
  },
  /** An address that starts the video at the position. @param {{ url: string, seconds: number }} input */
  'share.withTimestamp': ({ url, seconds }) => appendTimestamp(url, Math.floor(seconds)),
}
