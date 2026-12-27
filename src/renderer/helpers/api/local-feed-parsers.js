import { YTNodes, Utils, YT, Mixins, Misc } from 'youtubei.js'
import Autolinker from 'autolinker'
import { extractNumberFromString, calculatePublishedDate, parseViewCountText, escapeHTML, CHANNEL_HANDLE_REGEX, getChannelHandleFromUrl } from '../feed-metadata.js'
import { getYouTubeTextLanguage, isLocalizedCountText, isLocalizedRelativeTime, isPremiereText, parseCompactNumber, parseYouTubeDate } from '../youtube-text.js'
import { isCollaborativeVideoAuthor, parseLocalCollaboratorItems } from '../video-collaborators.js'
import { getThumbnailPreviewUrl } from '../thumbnailPreview.js'
import { getResultAuthorThumbnailUrl } from '../result-channel-avatar.js'
import { getOriginalChannelProfile } from './original-channel-name.js'

/**
 * Whether youtubei.js failed to load a playlist because YouTube shows an error alert,
 * such as that it doesn't exist or that its type is unviewable. Only the alert's type
 * says that, as YouTube translates its message.
 * @param {any} error
 * @returns {boolean}
 */
export function isLocalPlaylistAlertError(error) {
  return error?.message === 'The playlist does not exist.' ||
    (error?.info?.type === 'Alert' && error.info.alert_type === 'ERROR')
}

/**
 * Whether text runs show the original text rather than YouTube's translation of it,
 * so that their link titles and icons can be shown without a translation.
 * Only letters and digits are compared, as the runs drop or restyle formatting such as
 * `*bold*` and `- ` list items. Links can show a label instead of their URL, handle,
 * hashtag or time, so the original only needs one word for each of them.
 * @param {(Misc.TextRun|Misc.EmojiRun)[]} runs
 * @param {string} original
 * @returns {boolean}
 */
export function isOriginalLocalText(runs, original) {
  let text = ''
  /** The position of each character of `text` in `original` */
  const offsets = []
  for (const match of original.matchAll(/[\p{L}\p{N}]+/gu)) {
    text += match[0]
    for (let i = 0; i < match[0].length; i++) {
      offsets.push(match.index + i)
    }
  }

  let position = 0
  let links = 0
  /**
   * Whether the original text up to `end` can be the links since `position`
   * @param {number} end
   * @returns {-1 | 0 | 1 | 2} 2 if it can, 1 if it can but the text after it doesn't start
   * after whitespace like after a link, 0 if only a later end can, -1 if no later end can
   */
  const fitLinks = (end) => {
    if (links === 0) {
      return end === position ? 2 : -1
    }
    if (end === position) {
      return 0
    }
    const words = original.slice(offsets[position], offsets[end - 1] + 1).split(/\s+/)
      .filter(word => /[\p{L}\p{N}]/u.test(word)).length
    if (words > links) {
      return -1
    }
    return end === text.length || /\s/.test(original.slice(offsets[end - 1] + 1, offsets[end])) ? 2 : 1
  }

  for (const run of runs) {
    if ('endpoint' in run && run.endpoint) {
      links++
      continue
    }

    const segment = run.text.replaceAll(/[^\p{L}\p{N}]+/gu, '')
    if (!segment) {
      continue
    }
    // Prefer a match after whitespace, as the text can also appear inside a link, like `ATN Bangla` in `@ATNBanglaClips`
    let index = position - 1
    let fallback = -1
    let fit
    do {
      index = text.indexOf(segment, index + 1)
      fit = index === -1 ? -1 : fitLinks(index)
      if (fit === 1 && fallback === -1) {
        fallback = index
      }
    } while (fit === 0 || fit === 1)
    if (fit === -1) {
      index = fallback
    }
    if (index === -1) {
      return false
    }
    position = index + segment.length
    links = 0
  }
  return fitLinks(text.length) > 0
}

/**
 * Picks the trending chart from YouTube Music's charts page. Its title is localized, but it is the only
 * auto-generated (`OLAK5uy_`) playlist there. The global charts have no trending chart, so they fall back
 * to the first video chart, the daily top music videos.
 * @param {import('youtubei.js').IParsedResponse} charts
 * @returns {string | undefined} the playlist browse ID
 */
export function getLocalMusicChartPlaylistId(charts) {
  const playlists = charts.contents_memo?.getType(YTNodes.MusicTwoRowItem)
    .filter(item => item.item_type === 'playlist') ?? []

  return (playlists.find(item => item.id.startsWith('VLOLAK5uy_')) ?? playlists[0])?.id
}

/**
 * @typedef {object} ShowSeason
 * @property {string} season the number YouTube's show links name the season by
 * @property {string} title
 * @property {string} params the browse parameters that list the season's episodes
 */

/**
 * The seasons a show playlist's show page lists. Playlists that aren't shows list
 * "All episodes" and similar entries there instead, which name no season.
 * @param {import('youtubei.js').Helpers.Memo | undefined} memo
 * @returns {ShowSeason[]}
 */
export function parseLocalShowSeasons(memo) {
  const items = memo?.getType(YTNodes.PlaylistShowMetadata)[0]?.collection?.sub_menu_items ?? []
  return items.flatMap(item => {
    const url = item.endpoint?.metadata?.url
    const params = item.endpoint?.payload?.params
    if (typeof url !== 'string' || typeof params !== 'string') return []

    const season = new URL(url, 'https://www.youtube.com').searchParams.get('season')
    if (!season) return []

    return [{ season, title: item.title || season, params: decodeURIComponent(params) }]
  })
}

/**
 * Whether the duration on a video's thumbnail has the music icon.
 * @param {import('youtubei.js').YTNodes.Video | import('youtubei.js').YTNodes.CompactVideo} video
 */
export function hasMusicOverlay(video) {
  return video.thumbnail_overlays?.some(overlay => overlay.is(YTNodes.ThumbnailOverlayTimeStatus) && overlay.icon_type === 'MUSIC') ?? false
}

/**
 * Matches Invidious, where `authorVerified` also covers official artist channels.
 * @param {import('youtubei.js').Misc.Author | undefined} author
 */
export function getAuthorVerification(author) {
  return {
    authorVerified: !!(author?.is_verified || author?.is_verified_artist),
    authorVerifiedArtist: !!author?.is_verified_artist
  }
}

/**
 * Lockup views and channel page headers mark verified channels with an icon attached to the channel name.
 * Some lockup layouts set it as the metadata part's icon instead.
 * @param {import('youtubei.js').Misc.Text | undefined} text
 * @param {string} [iconName]
 */
export function getTextVerification(text, iconName) {
  const imageNames = (text?.runs ?? []).flatMap(run => {
    return run.attachment?.element?.type?.imageType?.image?.sources?.map(source => source.clientResource?.imageName) ?? []
  })
  if (iconName) imageNames.push(iconName)
  const authorVerifiedArtist = imageNames.includes('AUDIO_BADGE')

  return {
    authorVerified: authorVerifiedArtist || imageNames.includes('CHECK_CIRCLE_FILLED'),
    authorVerifiedArtist
  }
}

/**
 * @param {(isMembersOnly: boolean) => boolean} shouldHideMembersOnly
 * @param {() => boolean} [preferOriginalChannelNames] use the untranslated name channel pages keep in their microformat
 */
export function createLocalFeedParsers(shouldHideMembersOnly, preferOriginalChannelNames = () => false) {
  const TRACKING_PARAM_NAMES = [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_term',
    'utm_content',
  ]

  /**
   * @param {YT.Channel} channel
   * @param {boolean} onlyIdNameThumbnail
   */
  function parseLocalChannelHeader(channel, onlyIdNameThumbnail = false) {
    /** @type {string?} */
    let id
    /** @type {string} */
    let name
    /** @type {string?} */
    let thumbnailUrl
    /** @type {string?} */
    let bannerUrl
    /** @type {string?} */
    let subscriberText
    /** @type {string[]} */
    const tags = []
    let verification = { authorVerified: false, authorVerifiedArtist: false }

    switch (channel.header.type) {
      case 'C4TabbedHeader': {
        // example: Linus Tech Tips
        // https://www.youtube.com/channel/UCXuqSBlHAE6Xw-yeJA0Tunw

        /**
         * @type {import('youtubei.js').YTNodes.C4TabbedHeader}
         */
        const header = channel.header

        id = header.author.id
        name = header.author.name
        thumbnailUrl = header.author.best_thumbnail.url

        if (!onlyIdNameThumbnail) {
          bannerUrl = header.banner?.[0]?.url
          subscriberText = header.subscribers?.text
          verification = getAuthorVerification(header.author)
        }
        break
      }
      case 'CarouselHeader': {
        // examples: Music and YouTube Gaming
        // https://www.youtube.com/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ
        // https://www.youtube.com/channel/UCOpNcN46UbXVtpKMrmU4Abg

        /**
         * @type {import('youtubei.js').YTNodes.CarouselHeader}
         */
        const header = channel.header

        /**
         * @type {import('youtubei.js').YTNodes.TopicChannelDetails}
         */
        const topicChannelDetails = header.contents.find(node => node.type === 'TopicChannelDetails')
        name = topicChannelDetails.title.text
        thumbnailUrl = topicChannelDetails.avatar[0].url

        if (channel.metadata.external_id) {
          id = channel.metadata.external_id
        } else {
          id = topicChannelDetails.subscribe_button.channel_id
        }

        if (!onlyIdNameThumbnail) {
          subscriberText = topicChannelDetails.subtitle.text
        }
        break
      }
      case 'InteractiveTabbedHeader': {
        // example: Minecraft - Topic
        // https://www.youtube.com/channel/UCQvWX73GQygcwXOTSf_VDVg

        /**
         * @type {import('youtubei.js').YTNodes.InteractiveTabbedHeader}
         */
        const header = channel.header
        name = header.title.text
        thumbnailUrl = header.box_art.at(-1).url
        id = channel.current_tab?.endpoint.payload.browseId

        if (!onlyIdNameThumbnail) {
          bannerUrl = header.banner[0]?.url

          const badges = header.badges.map(badge => badge.label).filter(tag => tag)
          tags.push(...badges)
        }
        break
      }
      case 'PageHeader': {
        // example: YouTube Gaming
        // https://www.youtube.com/channel/UCOpNcN46UbXVtpKMrmU4Abg

        // User channels (an A/B test at the time of writing)

        /**
         * @type {import('youtubei.js').YTNodes.PageHeader}
         */
        const header = channel.header

        name = header.content.title.text.text
        if (header.content.image) {
          if (header.content.image.type === 'ContentPreviewImageView') {
            /** @type {import('youtubei.js').YTNodes.ContentPreviewImageView} */
            const image = header.content.image

            thumbnailUrl = image.image[0].url
          } else {
            /** @type {import('youtubei.js').YTNodes.DecoratedAvatarView} */
            const image = header.content.image
            thumbnailUrl = image.avatar?.image[0].url
          }
        } else if (header.content.animated_image) {
          thumbnailUrl = header.content.animated_image.image[0].url
        }

        if (!thumbnailUrl && channel.metadata.thumbnail) {
          thumbnailUrl = channel.metadata.thumbnail[0].url
        }

        if (!onlyIdNameThumbnail) {
          verification = getTextVerification(header.content.title.text)
        }

        if (!onlyIdNameThumbnail && header.content.banner) {
          bannerUrl = header.content.banner.image[0]?.url
        }

        if (header.content.actions) {
          const modal = header.content.actions.actions_rows[0].actions[0].on_tap.modal

          if (modal && modal.type === 'ModalWithTitleAndButton') {
            /** @type {import('youtubei.js').YTNodes.ModalWithTitleAndButton} */
            const typedModal = modal

            id = typedModal.button.endpoint.next_endpoint?.payload.browseId
          }
        } else if (channel.metadata.external_id) {
          id = channel.metadata.external_id
        }

        if (!onlyIdNameThumbnail && header.content.metadata) {
          // YouTube has already changed the indexes for where the information is stored once,
          // so we should search for it instead of using hardcoded indexes, just to be safe for the future

          const partTexts = header.content.metadata.metadata_rows
            .flatMap(row => row.metadata_parts ? row.metadata_parts : [])
            .map(part => part.text?.text)
            .filter(text => typeof text === 'string')
          subscriberText = partTexts.find(text => text.includes('subscriber'))

          // Other languages translate "subscribers", but the count comes before the video count.
          // Channels that hide their subscriber count only have the video count.
          const counts = partTexts.filter(text => !text.startsWith('@') && /\p{Nd}/u.test(text))
          if (!subscriberText && counts.length >= 2) {
            subscriberText = counts[0]
          }
        }

        break
      }
    }

    // YouTube translates channel names in the header, but not in the microformat.
    // Topic channels have no microformat name.
    if (preferOriginalChannelNames()) {
      name = getOriginalChannelProfile(channel.page?.microformat).name ?? name
    }

    const handle = getChannelHandleFromUrl(channel.metadata?.vanity_channel_url)

    if (onlyIdNameThumbnail) {
      return {
        id,
        name,
        thumbnailUrl,
        handle
      }
    }

    return {
      id,
      name,
      thumbnailUrl,
      handle,
      bannerUrl,
      subscriberText,
      tags,
      ...verification
    }
  }

  /**
   * @param {(import('youtubei.js').YTNodes.Video | import('youtubei.js').YTNodes.LockupView)[]} videos
   * @param {string} channelId
   * @param {string} channelName
   */
  function parseLocalChannelVideos(videos, channelId, channelName) {
    const parsedVideos = []

    for (const video of videos) {
      // `BADGE_STYLE_TYPE_MEMBERS_ONLY` used for both `members only` and `members first` videos
      const isMembersOnly = video.is(YTNodes.Video) &&
        video.badges.some(badge => badge.style === 'BADGE_STYLE_TYPE_MEMBERS_ONLY')
      if (shouldHideMembersOnly(isMembersOnly)) {
        continue
      }
      const parsedVideo = parseLocalListVideo(video, channelId, channelName)
      if (parsedVideo != null) {
        parsedVideos.push(parsedVideo)
      }
    }

    return parsedVideos
  }

  /**
   * Videos another channel uploaded with this channel as a collaborator.
   * YouTube lists them on the channel's Home tab, usually in a Collaborations
   * shelf, but not on its Videos tab or in its feeds.
   * @param {(import('youtubei.js').YTNodes.Video | import('youtubei.js').YTNodes.LockupView)[]} videos the Home tab's videos
   * @param {string} channelId
   */
  function parseLocalChannelCollaborations(videos, channelId) {
    const videoIds = new Set()
    return parseLocalChannelVideos(videos.filter(video => video.is(YTNodes.Video, YTNodes.LockupView)), channelId, undefined)
      .flatMap(video => {
        // The uploader comes first in the collaborator list
        const uploaderId = video.collaborators?.[0]?.id
        if (
          video.type !== 'video' || video.isShort || videoIds.has(video.videoId) ||
          !uploaderId || uploaderId === channelId ||
          !video.collaborators.some(collaborator => collaborator.id === channelId)
        ) {
          return []
        }
        videoIds.add(video.videoId)
        return [{ ...video, authorId: uploaderId, isCollaboration: true }]
      })
  }

  /**
   * @param {YTNodes.ReelItem | YTNodes.ShortsLockupView} short
   * @param {string} [channelId]
   * @param {string} [channelName]
   */
  function parseShort(short, channelId, channelName) {
    if (short.type === 'ReelItem') {
      /** @type {import('youtubei.js').YTNodes.ReelItem} */
      const reelItem = short

      return {
        type: 'video',
        videoId: reelItem.id,
        title: reelItem.title.text?.trim(),
        author: channelName,
        authorId: channelId,
        viewCount: reelItem.views.isEmpty() ? null : parseLocalSubscriberCount(reelItem.views.text),
        thumbnailUrl: reelItem.thumbnails.at(0)?.url,
        lowResolutionThumbnailUrl: reelItem.thumbnails.at(-1)?.url,
        isShort: true,
        lengthSeconds: ''
      }
    } else {
      /** @type {import('youtubei.js').YTNodes.ShortsLockupView} */
      const shortsLockupView = short

      return {
        type: 'video',
        videoId: shortsLockupView.on_tap_endpoint.payload.videoId,
        title: (shortsLockupView.overlay_metadata.primary_text?.text ?? getShortsLockupAccessibleTitle(shortsLockupView))?.trim(),
        author: channelName,
        authorId: channelId,
        viewCount: shortsLockupView.overlay_metadata.secondary_text ? parseLocalSubscriberCount(shortsLockupView.overlay_metadata.secondary_text.text) : null,
        thumbnailUrl: getShortsLockupThumbnailUrl(shortsLockupView),
        lowResolutionThumbnailUrl: getShortsLockupThumbnailUrl(shortsLockupView, -1),
        isShort: true,
        lengthSeconds: ''
      }
    }
  }

  /**
   * Slim lockups, such as on hashtag pages, only carry the title in their
   * accessibility text, e.g. "Title, 1.2 thousand views - play Short"
   * @param {import('youtubei.js').YTNodes.ShortsLockupView} short
   */
  function getShortsLockupAccessibleTitle(short) {
    const text = short.accessibility_text ?? ''
    // The last list separator, which other languages write as "、" or "، "
    const end = Math.max(...[', ', '、', '، ', '，'].map(separator => text.lastIndexOf(separator)))
    return end === -1 ? text : text.slice(0, end)
  }

  /**
   * @param {(import('youtubei.js').YTNodes.ReelItem | import('youtubei.js').YTNodes.ShortsLockupView)[]} shorts
   * @param {string} [channelId]
   * @param {string} [channelName]
   */
  function parseLocalChannelShorts(shorts, channelId, channelName) {
    return shorts.map(short => parseShort(short, channelId, channelName))
  }

  /**
   * @param {(YTNodes.Playlist | YTNodes.GridPlaylist | YTNodes.GridShow | YTNodes.LockupView)[]} playlists
   * @param {string} [channelId]
   * @param {string} [channelName]
   */
  function parseLocalListPlaylists(playlists, channelId = undefined, channelName = undefined) {
    return playlists.map(playlist => parseLocalListPlaylist(playlist, channelId, channelName)).filter(Boolean)
  }

  /**
   * @param {YTNodes.Playlist | YTNodes.GridPlaylist | YTNodes.GridShow | YTNodes.LockupView} playlist
   * @param {string} channelId
   * @param {string} channelName
   */
  function parseLocalListPlaylist(playlist, channelId = undefined, channelName = undefined) {
    if (playlist.type === 'LockupView') {
      return parseLockupView(playlist, channelId, channelName)
    } else if (playlist.type === 'CompactStation') {
      /** @type {import('youtubei.js').YTNodes.CompactStation} */
      const compactStation = playlist

      return {
        type: 'playlist',
        dataSource: 'local',
        title: compactStation.title.text,
        thumbnail: compactStation.thumbnail[1].url,
        playlistId: compactStation.endpoint.payload.playlistId,
        videoCount: extractNumberFromString(compactStation.video_count.text)
      }
    } else if (playlist.type === 'GridPlaylist') {
      /** @type {import('youtubei.js').YTNodes.GridPlaylist} */
      const gridPlaylist = playlist

      return {
        type: 'playlist',
        dataSource: 'local',
        title: gridPlaylist.title.text,
        thumbnail: gridPlaylist.thumbnails.at(0).url,
        playlistId: gridPlaylist.id,
        channelName: gridPlaylist.author?.name,
        channelId: gridPlaylist.author?.id,
        ...getAuthorVerification(gridPlaylist.author),
        authorThumbnailUrl: getResultAuthorThumbnailUrl(gridPlaylist),
        videoCount: extractNumberFromString(gridPlaylist.video_count.text),
        isAlbum: gridPlaylist.thumbnail_overlays?.some(overlay => overlay.icon_type === 'MUSIC') ?? false
      }
    } else if (playlist.type === 'GridShow') {
      /** @type {YTNodes.GridShow} */
      const gridShow = playlist
      const playlistId = gridShow.endpoint?.payload?.browseId?.replace(/^VL/, '')
      if (!playlistId) return null

      return {
        type: 'playlist',
        dataSource: 'local',
        title: gridShow.title?.text ?? '',
        thumbnail: gridShow.thumbnail_renderer?.thumbnail[0]?.url ?? '',
        playlistId,
        channelName: gridShow.author?.name && gridShow.author.name !== 'N/A' ? gridShow.author.name : channelName,
        channelId: gridShow.author?.id && gridShow.author.id !== 'N/A' ? gridShow.author.id : channelId,
        authorThumbnailUrl: getResultAuthorThumbnailUrl(gridShow),
        videoCount: undefined,
        itemCountText: gridShow.thumbnail_overlays[0]?.text?.text ?? '',
        isShow: true,
      }
    } else {
      let internalChannelName
      let internalChannelId = null

      if (playlist.author && playlist.author.id !== 'N/A') {
        if (playlist.author instanceof Misc.Text) {
          internalChannelName = playlist.author.text

          if (channelId) {
            internalChannelId = channelId
          }
        } else {
          internalChannelName = playlist.author.name === 'N/A'
            ? channelName || playlist.author.name
            : playlist.author.name
          internalChannelId = playlist.author.id
        }
      } else if (channelId || channelName) {
        internalChannelName = channelName
        internalChannelId = channelId
      } else if (playlist.author?.name) {
        // auto-generated album playlists don't have an author
        // so in search results, the author text is "Playlist" and doesn't have a link or channel ID
        internalChannelName = playlist.author.name
      }

      /** @type {import('youtubei.js').YTNodes.PlaylistVideoThumbnail} */
      const thumbnailRenderer = playlist.thumbnail_renderer

      return {
        type: 'playlist',
        dataSource: 'local',
        title: playlist.title.text,
        thumbnail: thumbnailRenderer ? thumbnailRenderer.thumbnail[0].url : playlist.thumbnails[0].url,
        channelName: internalChannelName,
        channelId: internalChannelId,
        ...getAuthorVerification(playlist.author),
        authorThumbnailUrl: getResultAuthorThumbnailUrl(playlist),
        playlistId: playlist.id,
        videoCount: extractNumberFromString(playlist.video_count.text),
        isCourse: playlist.thumbnail_overlays?.some(overlay => overlay.icon_type === 'COURSE') ?? false,
        isAlbum: playlist.thumbnail_overlays?.some(overlay => overlay.icon_type === 'MUSIC') ?? false
      }
    }
  }

  /**
   * @param {import('youtubei.js').YTNodes.PlaylistVideo|import('youtubei.js').YTNodes.ReelItem|import('youtubei.js').YTNodes.ShortsLockupView|import('youtubei.js').YTNodes.LockupView} video
   */
  function parseLocalPlaylistVideo(video) {
    if (video.type === 'LockupView') {
      return parseLockupView(video)
    } else if (video.type === 'ReelItem') {
      /** @type {import('youtubei.js').YTNodes.ReelItem} */
      const short = video

      return {
        type: 'video',
        videoId: short.id,
        title: short.title.text?.trim(),
        viewCount: parseLocalSubscriberCount(short.views.text),
        thumbnailUrl: short.thumbnails.at(0)?.url,
        lowResolutionThumbnailUrl: short.thumbnails.at(-1)?.url,
        isShort: true,
        lengthSeconds: ''
      }
    } else if (video.type === 'ShortsLockupView') {
      /** @type {import('youtubei.js').YTNodes.ShortsLockupView} */
      const shortsLockupView = video

      let viewCount = null

      if (shortsLockupView.overlay_metadata.secondary_text?.text) {
        const views = parseLocalSubscriberCount(shortsLockupView.overlay_metadata.secondary_text.text)
        if (!isNaN(views)) viewCount = views
      } else if (shortsLockupView.accessibility_text) {
        // Without the secondary text, the accessiblity text is the only place with the view count.
        // It follows the title, which can contain a count too.
        const title = shortsLockupView.overlay_metadata.primary_text?.text ?? ''
        const text = shortsLockupView.accessibility_text
        const countText = title && text.startsWith(title) ? text.slice(title.length) : text
        // the `.*\s+` at the start of the regex, ensures we match the last occurence
        // just in case the video title also contains that pattern
        const match = countText.match(/.*\s+(\d+(?:[,.]\d+)?\s?(?:[BKMbkm]|thousand|[bm]illion)?|no)\s+views?/)

        if (match) {
          const count = match[1]

          // as it's rare that a video has no views,
          // checking the length allows us to avoid running toLowerCase unless we have to
          if (count.length === 2 && count === 'no') {
            viewCount = 0
          } else {
            const views = parseLocalSubscriberCount(count)

            if (!isNaN(views)) {
              viewCount = views
            }
          }
        } else if (countText !== text) {
          // Other languages translate "views"
          const views = /\p{Nd}/u.test(countText) ? parseLocalSubscriberCount(countText) : NaN
          if (!isNaN(views)) viewCount = views
        }
      }

      return {
        type: 'video',
        videoId: shortsLockupView.on_tap_endpoint.payload.videoId,
        title: shortsLockupView.overlay_metadata.primary_text.text?.trim(),
        viewCount,
        thumbnailUrl: getShortsLockupThumbnailUrl(shortsLockupView),
        lowResolutionThumbnailUrl: getShortsLockupThumbnailUrl(shortsLockupView, -1),
        isShort: true,
        lengthSeconds: ''
      }
    } else {
      /** @type {import('youtubei.js').YTNodes.PlaylistVideo} */
      const video_ = video

      let viewCount = null

      const viewsText = video_.video_info.runs?.find(run => isViewCountText(run.text))?.text

      if (viewsText) {
        const views = parseLocalSubscriberCount(viewsText)
        if (!isNaN(views)) {
          viewCount = views
        }
      }

      let publishedText
      // normal videos have 3 text runs with the last one containing the published date
      // OR no runs and just text with the published date (if the view count is missing)
      // live videos have 2 text runs with the number of people watching
      // upcoming either videos don't have any info text or the number of people waiting,
      // but we have the premiere date for those, so we don't need the published date

      if (!video_.is_upcoming && !video_.is_live) {
        const hasRuns = !!video_.video_info.runs

        if (hasRuns && video_.video_info.runs.length === 3) {
          publishedText = video_.video_info.runs[2].text
        } else if (!hasRuns && video_.video_info.text) {
          publishedText = video_.video_info.text
        }
      }

      const published = calculatePublishedDate(
        publishedText,
        video_.is_live,
        video_.is_upcoming,
        video_.upcoming
      )

      return {
        type: 'video',
        videoId: video_.id,
        title: video_.title.text?.trim(),
        // YouTube.js names the author N/A when the entry has no byline, as a show season's episodes don't
        author: video_.author?.name !== 'N/A' ? video_.author?.name : undefined,
        authorId: (video_.author?.id != null && video_.author.id !== 'N/A') ? video_.author.id : null,
        ...getAuthorVerification(video_.author),
        hasCollaborators: (video_.author?.id == null || video_.author.id === 'N/A') && isCollaborativeVideoAuthor(video_.author?.name),
        viewCount,
        published,
        lengthSeconds: isNaN(video_.duration.seconds) ? '' : video_.duration.seconds,
        liveNow: video_.is_live,
        isUpcoming: video_.is_upcoming,
        premiereDate: video_.upcoming
      }
    }
  }

  /**
   * Parses playlist entries and removes members-only videos unless authenticated playback is configured.
   * @param {(import('youtubei.js').YTNodes.PlaylistVideo|import('youtubei.js').YTNodes.ReelItem|import('youtubei.js').YTNodes.ShortsLockupView|import('youtubei.js').YTNodes.LockupView)[]} videos
   * @param {string} [channelId] the channel whose uploads playlist this is. Its
   * Shorts and collaborations name no single author, so they get this one.
   */
  function parseLocalPlaylistVideos(videos, channelId) {
    const parsed = videos.map(parseLocalPlaylistVideo).filter(video => video != null)
    if (channelId) parsed.forEach(video => { video.authorId ??= channelId })
    return parsed
  }

  /**
   * @param {import('youtubei.js').YTNodes.ShortsLockupView} short
   * @param {number} [index]
   * @returns {string | undefined}
   */
  function getShortsLockupThumbnailUrl(short, index = 0) {
    const thumbnails = short.thumbnail?.length ? short.thumbnail : short.thumbnail_view_model?.image
    return thumbnails?.at(index)?.url
  }

  /**
   * @param {import('youtubei.js').YTNodes.Video | import('youtubei.js').YTNodes.Movie} item
   * @param {string} [channelId]
   * @param {string} [channelName]
   */
  function parseLocalListVideo(item, channelId, channelName) {
    if (item.type === 'Movie') {
      /** @type {import('youtubei.js').YTNodes.Movie} */
      const movie = item

      return {
        type: 'video',
        videoId: movie.id,
        thumbnailPreviewUrl: getThumbnailPreviewUrl(movie),
        title: movie.title.text?.trim(),
        author: movie.author && movie.author.name !== 'N/A' ? movie.author.name : channelName,
        authorId: movie.author && movie.author.id !== 'N/A' ? movie.author.id : channelId,
        ...getAuthorVerification(movie.author),
        description: movie.description_snippet?.text,
        lengthSeconds: isNaN(movie.duration.seconds) ? '' : movie.duration.seconds,
        liveNow: false,
        isUpcoming: false,
      }
    } else if (item.type === 'GridVideo') {
      /** @type {import('youtubei.js').YTNodes.GridVideo} */
      const video = item

      // This can happen for unavailable clip on channel home page
      if (!video.video_id) {
        return null
      }

      let publishedText

      if (video.published != null && !video.published.isEmpty()) {
        publishedText = video.published.text
      }

      // The duration's "LIVE" is translated, but not the overlay's style
      const isLive = video.duration.text === 'LIVE' ||
        (video.thumbnail_overlays?.some(overlay => overlay.is(YTNodes.ThumbnailOverlayTimeStatus) && overlay.style === 'LIVE') ?? false)

      const published = calculatePublishedDate(
        publishedText,
        video.is_live,
        video.is_upcoming || video.is_premiere,
        video.upcoming
      )

      return {
        type: 'video',
        videoId: video.video_id,
        thumbnailPreviewUrl: getThumbnailPreviewUrl(video),
        title: video.title.text?.trim(),
        author: video.author?.name ?? channelName,
        authorId: (video.author?.id != null && video.author.id !== 'N/A') ? video.author.id : channelId,
        ...getAuthorVerification(video.author),
        hasCollaborators: (video.author?.id == null || video.author.id === 'N/A') && isCollaborativeVideoAuthor(video.author?.name),
        collaborators: parseLocalCollaboratorItems(video.author?.collaborators),
        viewCount: video.views.text == null ? null : extractNumberFromString(video.views.text),
        published,
        lengthSeconds: isLive ? '' : Utils.timeToSeconds(video.duration.text),
        isUpcoming: video.is_upcoming,
        isPremiere: video.is_premiere,
        premiereDate: video.upcoming,
        liveNow: isLive
      }
    } else if (item.type === 'GridMovie') {
      /** @type {import('youtubei.js').YTNodes.GridMovie} */
      const movie = item
      return {
        type: 'video',
        videoId: movie.id,
        thumbnailPreviewUrl: getThumbnailPreviewUrl(movie),
        title: movie.title.text,
        author: movie.author && movie.author.name !== 'N/A' ? movie.author.name : channelName,
        authorId: movie.author && movie.author.id !== 'N/A' ? movie.author.id : channelId,
        ...getAuthorVerification(movie.author),
        // Unlike Movie's, GridMovie's duration is a text, or null without one
        lengthSeconds: DURATION_BADGE_REGEX.test(movie.duration?.text ?? '') ? Utils.timeToSeconds(movie.duration.text) : '',
        isUpcoming: movie.is_upcoming,
        premiereDate: movie.upcoming
      }
    } else if (item.type === 'LockupView') {
      return parseLockupView(item, channelId, channelName)
    } else {
      /** @type {import('youtubei.js').YTNodes.Video} */
      const video = item
      const isMembersOnly = video.badges.some(badge => badge.style === 'BADGE_STYLE_TYPE_MEMBERS_ONLY')

      // When video is passed in via like community post attachment. Its title is translated,
      // but such a video has neither a channel nor a publication time nor views.
      if (video.title?.text === 'This video isn\'t publicly available' ||
        ((!video.author?.id || video.author.id === 'N/A') && video.author?.name === 'N/A' && (video.published?.isEmpty() ?? true) &&
          !video.view_count?.text && !video.short_view_count?.text && !video.upcoming)) {
        return null
      }

      let publishedText

      if (video.published != null && !video.published.isEmpty()) {
        publishedText = video.published.text
      }

      // The "PREMIERE" badge is translated. Unlike a stream, a premiere is an upload, which has a duration before it starts.
      const isPremiere = video.is_premiere || (!!video.length_text?.toString() &&
        (video.upcoming !== undefined || video.badges.some(badge => badge.style === 'BADGE_STYLE_TYPE_LIVE_NOW')))

      const published = calculatePublishedDate(
        publishedText,
        video.is_live,
        video.is_upcoming || isPremiere,
        video.upcoming
      )

      let viewCount = null

      if (video.view_count?.text) {
        viewCount = parseViewCountText(video.view_count.text)
      } else if (video.short_view_count?.text) {
        viewCount = parseViewCountText(video.short_view_count.text)
      }

      return {
        type: 'video',
        videoId: video.video_id,
        thumbnailPreviewUrl: getThumbnailPreviewUrl(video),
        title: video.title.text?.trim(),
        author: video.author.name !== 'N/A' ? video.author.name : channelName,
        authorId: video.author.id !== 'N/A' ? video.author.id : channelId,
        ...getAuthorVerification(video.author),
        authorThumbnailUrl: getResultAuthorThumbnailUrl(video),
        hasCollaborators: video.author.id === 'N/A' && isCollaborativeVideoAuthor(video.author.name),
        collaborators: parseLocalCollaboratorItems(video.author.collaborators),
        description: video.description,
        viewCount,
        published,
        lengthSeconds: isNaN(video.duration.seconds) ? '' : video.duration.seconds,
        liveNow: video.is_live,
        isPremiere,
        isUpcoming: video.is_upcoming || isPremiere,
        premiereDate: video.upcoming,
        is4k: video.is_4k,
        is8k: video.badges.some(badge => badge.label === '8K'),
        isNew: video.badges.some(badge => badge.label === 'New'),
        isVr180: video.badges.some(badge => badge.label === 'VR180'),
        isVr360: video.badges.some(badge => badge.label === '360°'),
        is3d: video.badges.some(badge => badge.label === '3D'),
        hasCaptions: video.has_captions,
        isMembersOnly,
        isMusic: hasMusicOverlay(video)
      }
    }
  }

  const VIEWS_OR_WATCHING_REGEX = /\d+(?:\.\d+)?\s?(?:[bkm]|thousand|[bm]illion)?\s(?:views?|watching|waiting)/i

  const VIEWS_IN_NUMBER_ONLY = /^\d+(\.\d)?[bkm]?$/i

  const UPCOMING_TIME_REGEX = /^(premieres?|scheduled for) /i

  const PUBLISH_TIME_REGEX = /^(streamed\s+)?\d+\s?\w+\s+ago/i

  const DURATION_BADGE_REGEX = /^[\d:,]+$/

  /**
   * @param {string | undefined} text
   */
  function isViewCountText(text) {
    if (typeof text !== 'string') { return false }

    return VIEWS_OR_WATCHING_REGEX.test(text) || VIEWS_IN_NUMBER_ONLY.test(text) || isLocalizedCountText(text)
  }

  /**
   * Unlike `isViewCountText`, doesn't take a channel name with a number, such as "Studio 71", for views
   * @param {string} text
   */
  function isStrictViewCountText(text) {
    return VIEWS_OR_WATCHING_REGEX.test(text) || VIEWS_IN_NUMBER_ONLY.test(text) || parseCompactNumber(text) !== null
  }

  /**
   * @param {string | undefined} text
   */
  function isPremieresTimeText(text) {
    if (typeof text !== 'string') { return false }

    return UPCOMING_TIME_REGEX.test(text)
  }

  /**
   * @param {string | undefined} text
   */
  function isPublishTimeText(text) {
    if (typeof text !== 'string') { return false }

    return PUBLISH_TIME_REGEX.test(text) || isLocalizedRelativeTime(text)
  }

  /**
   * @param {import('youtubei.js').YTNodes.LockupView} lockupView
   * @param {string | undefined} channelId
   * @param {string | undefined} channelName
   */
  function parseLockupView(lockupView, channelId = undefined, channelName = undefined) {
    switch (lockupView.content_type) {
      case 'ALBUM':
      case 'COURSE':
      case 'PLAYLIST':
      case 'PODCAST':
      case 'SHOW': {
        const thumbnailOverlayBadgeView = lockupView.content_image.primary_thumbnail.overlays
          .find(overlay => overlay.is(YTNodes.ThumbnailOverlayBadgeView))

        const playlistId = lockupView.content_id

        // Filter out mixes without playlist pages (we don't support watch page-only mixes)
        // https://wiki.archiveteam.org/index.php/YouTube/Technical_details#Playlists
        if (!playlistId || (playlistId.startsWith('RD') && !playlistId.startsWith('RDCL'))) {
          return null
        }

        const maybeChannelPart = lockupView.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts?.[0]
        const maybeChannelText = maybeChannelPart?.text
        let verification = getTextVerification(undefined)

        if (maybeChannelText && maybeChannelText.endpoint?.metadata.page_type === 'WEB_PAGE_TYPE_CHANNEL') {
          // Albums can name the channel "Playlist", in the app's language. The
          // caller's name of that channel is already the right one.
          if ((maybeChannelText.text !== 'Playlist' && maybeChannelText.endpoint.payload.browseId !== channelId) || !channelName) {
            channelName = maybeChannelText.text
          }
          channelId = maybeChannelText.endpoint.payload.browseId
          verification = getTextVerification(maybeChannelText, maybeChannelPart.icon_name)
        }

        const isShow = lockupView.content_type === 'SHOW'
        return {
          type: 'playlist',
          dataSource: 'local',
          playlistId,
          title: lockupView.metadata?.title?.text ?? '',
          thumbnail: lockupView.content_image.primary_thumbnail.image[0].url,
          channelName,
          channelId,
          ...verification,
          videoCount: isShow ? undefined : extractNumberFromString(thumbnailOverlayBadgeView.badges[0].text),
          ...(isShow ? { itemCountText: thumbnailOverlayBadgeView.badges[0].text } : {}),
          isPodcast: lockupView.content_type === 'PODCAST',
          isAlbum: lockupView.content_type === 'ALBUM' || (thumbnailOverlayBadgeView?.badges.some(badge => badge.icon_name === 'music') ?? false),
          isCourse: lockupView.content_type === 'COURSE' || (thumbnailOverlayBadgeView?.badges.some(badge => badge.icon_name === 'COURSE') ?? false),
          isShow,
        }
      }
      // The TV search's channels: a row with the handle and a row with the subscribers
      case 'CHANNEL': {
        if (!lockupView.content_id) return null

        const parts = (lockupView.metadata?.metadata?.metadata_rows ?? [])
          .flatMap(row => row.metadata_parts ?? [])
          .map(part => part.text?.text?.trim())
          .filter(Boolean)
        const handle = parts.find(text => text.startsWith('@')) ?? null
        const subscribers = parts.filter(text => !text.startsWith('@'))
          .map(text => parseLocalSubscriberCount(text))
          .find(count => !isNaN(count)) ?? null
        const thumbnail = lockupView.content_image?.image
          ?.reduce((best, image) => image.width > best.width ? image : best)?.url

        return {
          type: 'channel',
          dataSource: 'local',
          thumbnail: thumbnail?.replace(/^\/\//, 'https://') ?? '',
          name: lockupView.metadata?.title?.text?.trim() ?? '',
          id: lockupView.content_id,
          subscribers,
          videos: null,
          handle,
          descriptionShort: ''
        }
      }
      case 'MUSIC':
      case 'SHORT':
      case 'STATION':
      case 'VIDEO': {
        if (!lockupView.content_id) return null

        const isStation = lockupView.content_type === 'STATION'
        let publishedText
        let lengthSeconds = ''
        let liveNow = false
        let isPremiere = false
        let isUpcoming = false
        let premiereDate

        const isMemberOnly = lockupView.metadata?.metadata?.metadata_rows?.some(row => {
          return row.badges?.some(badge => badge.style === 'BADGE_MEMBERS_ONLY')
        })
        if (shouldHideMembersOnly(isMemberOnly)) {
          return null
        }

        /** @type {YTNodes.ThumbnailBottomOverlayView | undefined } */
        const thumbnailBottomOverlayView = lockupView.content_image?.overlays?.firstOfType(YTNodes.ThumbnailBottomOverlayView) ??
          lockupView.content_image?.primary_thumbnail?.overlays?.firstOfType(YTNodes.ThumbnailBottomOverlayView)

        // YouTube changed the metadata row structure in 2026. The layout can now be any of:
        //   - 2 rows: [author] [views, date]            (e.g. related videos / Up Next)
        //   - 1 row:  [views, date]                     (e.g. channel video tabs, where the uploader row is omitted)
        //   - 1 row:  [date, views]                     (parts can also appear in reverse order)
        //   - 1 row:  [views]                           (e.g. live streams with watching count only)
        // Detect the uploader row structurally (only when 2+ rows are present),
        // and search every part dynamically for views and dates so the part order doesn't matter.
        // Rows of badges alone, such as "Members only", are neither the author's nor the stats'
        const metadataRows = (lockupView.metadata?.metadata?.metadata_rows ?? []).filter(row => row.metadata_parts?.length)
        const metadataParts = metadataRows.flatMap(row => row.metadata_parts ?? [])

        // The first of several rows is the byline, whose "and 2 more" or "2 Minute Papers" isn't a stat
        const statsParts = metadataRows.length >= 2 ? metadataRows.slice(1).flatMap(row => row.metadata_parts ?? []) : metadataParts

        const findPartText = (predicate) => metadataParts
          .find(part => part.text?.text && predicate(part.text.text))?.text?.text

        if (thumbnailBottomOverlayView) {
          const liveBadge = thumbnailBottomOverlayView.badges.find(badge =>
            badge.badge_style === 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' ||
            badge.icon_name === 'LIVE'
          )

          if (liveBadge) {
            liveNow = true
            isPremiere = isPremiereText(liveBadge.text, 'live')
          } else if (thumbnailBottomOverlayView.badges.some(badge => badge.text?.toLowerCase() === 'upcoming') ||
            // The translated "Upcoming" badge replaces the duration, and a date replaces the publication time
            (lockupView.content_type === 'VIDEO' && thumbnailBottomOverlayView.badges.length > 0 &&
              !thumbnailBottomOverlayView.badges.some(badge => DURATION_BADGE_REGEX.test(badge.text ?? '')) &&
              !metadataParts.some(part => isPublishTimeText(part.text?.text)) &&
              metadataParts.some(part => parseYouTubeDate(part.text?.text) !== null))) {
            isUpcoming = true
            isPremiere = metadataParts.some(part => isPremiereText(part.text?.text, 'upcoming'))

            // The premiere date can be in any non-views, non-relative-time part, often with a
            // "Premieres "/"Scheduled for " prefix that breaks Date.parse. Try every candidate
            // part (with and without the prefix stripped) and keep the first one that parses.
            for (const part of metadataParts) {
              const text = part.text?.text
              if (!text || VIEWS_OR_WATCHING_REGEX.test(text) || isPublishTimeText(text)) continue

              // Date reads "03.04.26" as March 4, so only English text falls back to it
              let parsed = new Date(parseYouTubeDate(text) ?? NaN)
              if (isNaN(parsed.getTime()) && getYouTubeTextLanguage() === 'en') {
                parsed = new Date(text)
                if (isNaN(parsed.getTime())) {
                  const stripped = text.replace(/^(premieres?|premiered|scheduled for)\s+/i, '').trim()
                  if (stripped && stripped !== text) {
                    parsed = new Date(stripped)
                  }
                }
              }

              if (!isNaN(parsed.getTime())) {
                premiereDate = parsed
                break
              }
            }
          } else {
            const durationBadge = thumbnailBottomOverlayView.badges.find(badge => DURATION_BADGE_REGEX.test(badge.text))

            if (durationBadge) {
              lengthSeconds = Utils.timeToSeconds(durationBadge.text)
            }

            // Without a full match, accept the time unit alone, as YouTube's wording can differ from Intl's
            publishedText = findPartText(isPublishTimeText) ??
              statsParts.find(part => part.text?.text && !isStrictViewCountText(part.text.text) &&
                isLocalizedRelativeTime(part.text.text, true))?.text?.text
          }
        }

        let viewCount = null

        // Channel names such as "71K" in the byline look like counts
        const viewsText = statsParts.find(part => part.text?.text &&
          (VIEWS_OR_WATCHING_REGEX.test(part.text.text) || VIEWS_IN_NUMBER_ONLY.test(part.text.text)))?.text?.text ??
          statsParts.find(part => part.text?.text && isViewCountText(part.text.text))?.text?.text

        if (viewsText) {
          const views = parseLocalSubscriberCount(viewsText)

          if (!isNaN(views)) {
            viewCount = views
          }
        }

        // Author/channel detection:
        // 1. Prefer a part whose text endpoint links to a channel (subscription feed)
        // 2. When YouTube uses a 2+ row layout without channel endpoints (e.g. recommended),
        //    the uploader name is the first part of the first row if it's not views/date text
        // 3. Otherwise fall back to channelName/channelId from the caller (e.g. channel video tabs)
        let authorMetadataPart = metadataParts
          .find(part => part.text?.endpoint?.metadata.page_type === 'WEB_PAGE_TYPE_CHANNEL')

        if (!authorMetadataPart && metadataRows.length >= 2) {
          const firstPart = metadataRows[0].metadata_parts?.[0]
          const firstPartText = firstPart?.text?.text

          // Channel names such as "Studio 40K" look like abbreviated counts, so those only count when the later rows lack the views
          const isFirstRowViews = text => VIEWS_OR_WATCHING_REGEX.test(text) || VIEWS_IN_NUMBER_ONLY.test(text) ||
            (!statsParts.some(part => isViewCountText(part.text?.text)) && parseCompactNumber(text) !== null)

          if (firstPartText && !isFirstRowViews(firstPartText) && !isPublishTimeText(firstPartText) && !firstPartText.endsWith('ago') && !isPremieresTimeText(firstPartText)) {
            authorMetadataPart = firstPart
          }
        }

        const authorPart = authorMetadataPart?.text

        const imageEndpoint = lockupView.metadata?.image?.renderer_context?.command_context?.on_tap
        const imageAuthorId = imageEndpoint?.payload?.browseId
        const collaborators = parseLocalCollaboratorItems(
          imageEndpoint?.command?.inline_content?.custom_content?.items
            ?.filter(item => item.renderer_context?.command_context?.on_tap?.metadata?.page_type === 'WEB_PAGE_TYPE_CHANNEL')
        )
        let author = authorPart?.text ?? channelName ??
          metadataParts.find(part => part.avatar_stack?.text?.text)?.avatar_stack.text.text

        // Recommendations split a collaboration byline into the primary channel
        // and a localized "and <channel>" or "and N more" part
        const firstRowParts = metadataRows[0]?.metadata_parts
        const collaboratorsText = firstRowParts?.[1]?.text?.text?.trim()
        if (collaborators.length > 1 && collaboratorsText && authorMetadataPart === firstRowParts[0]) {
          author = `${author.trim()} ${collaboratorsText}`
        }

        const authorEndpoint = authorPart?.endpoint?.payload?.browseId ? authorPart.endpoint : imageAuthorId ? imageEndpoint : undefined
        const authorId = authorEndpoint?.payload.browseId ?? channelId
        // The fallback channel name is the uploader's own, even when it contains "and"
        // An avatar that links to one channel isn't a collaboration, even when the name joins words with "and"
        const hasCollaborators = collaborators.length > 1 ||
          (authorPart?.endpoint == null && !imageAuthorId && author !== channelName && isCollaborativeVideoAuthor(author))

        return {
          type: 'video',
          videoId: lockupView.content_id,
          thumbnailPreviewUrl: getThumbnailPreviewUrl(lockupView),
          title: lockupView.metadata?.title?.text?.trim() ?? '',
          author,
          authorId,
          ...getTextVerification(authorPart, authorMetadataPart?.icon_name),
          hasCollaborators,
          collaborators,
          viewCount,
          published: calculatePublishedDate(publishedText, liveNow, isUpcoming, premiereDate),
          lengthSeconds,
          liveNow,
          isPremiere,
          isUpcoming,
          premiereDate,
          isStation,
          isShort: lockupView.content_type === 'SHORT',
          isMembersOnly: Boolean(isMemberOnly),
          // The TV search marks music with the lockup's type instead of a badge
          isMusic: lockupView.content_type === 'MUSIC' ||
            (thumbnailBottomOverlayView?.badges.some(badge => badge.icon_name === 'MUSIC') ?? false)
        }
      }
      case 'MOVIE': {
        if (!lockupView.content_id) return null

        let lengthSeconds = ''
        let authorId
        let author

        /** @type {YTNodes.ThumbnailBottomOverlayView | undefined } */
        const thumbnailBottomOverlayView = lockupView.content_image?.overlays?.firstOfType(YTNodes.ThumbnailBottomOverlayView) ??
          lockupView.content_image?.primary_thumbnail?.overlays?.firstOfType(YTNodes.ThumbnailBottomOverlayView)

        const durationBadge = thumbnailBottomOverlayView?.badges.find(badge => DURATION_BADGE_REGEX.test(badge.text ?? ''))
        if (durationBadge) {
          lengthSeconds = Utils.timeToSeconds(durationBadge.text)
        }

        const avatar = lockupView.metadata?.image
        if (avatar?.is(YTNodes.DecoratedAvatarView)) {
          const potentialAuthor = avatar.a11y_label?.replace(/go to channel/i, '').trim()

          // If the replace call above didn't work, YouTube probably changed the format so we shouldn't use the text
          if (potentialAuthor && potentialAuthor !== avatar.a11y_label) {
            author = potentialAuthor
          }

          const onTap = avatar.renderer_context?.command_context?.on_tap
          if (author && onTap?.metadata.page_type === 'WEB_PAGE_TYPE_CHANNEL') {
            authorId = onTap.payload.browseId
          }
        }

        return {
          type: 'video',
          videoId: lockupView.content_id,
          thumbnailPreviewUrl: getThumbnailPreviewUrl(lockupView),
          title: lockupView.metadata?.title?.text?.trim() ?? '',
          author: author ?? channelName,
          authorId: authorId ?? channelId,
          lengthSeconds,
          liveNow: false,
          isUpcoming: false
        }
      }
      default:
        console.warn(`Unknown lockup content type: ${lockupView.content_type}`, lockupView)
        return null
    }
  }

  /**
   * YouTube shows some links in descriptions as an icon followed by a short label instead of their URL:
   * videos and playlists as `• Title`, channels and social media profiles as `/ name`.
   * The run holds the icon as an attachment, e.g. `   • Title  `.
   * @param {Misc.TextRun} run
   * @param {string} text the run's escaped text
   * @param {string} url
   * @param {'•' | '/'} separator
   * @returns {string | null} a link marked with the icon's name in `data-link-icon`,
   * which the description draws locally, or null if the run doesn't have that shape
   */
  function parseLocalIconLink(run, text, url, separator) {
    if (!run.attachment) {
      return null
    }

    const label = (separator === '•' ? /^\s*•(.*)$/su : /^\s*\/(.*)$/su).exec(text)?.[1].trim()
    if (!label) {
      return null
    }

    const imageUrl = run.attachment.element?.type?.imageType?.image?.sources?.[0]?.url ?? ''
    const icon = /\/social_media\/([a-z\d]+)_/.exec(imageUrl)?.[1] ?? (imageUrl.includes('/yt_favicon') ? 'youtube' : 'link')
    return `<a href="${escapeHTML(url)}" data-link-icon="${icon}">${getFullIconLinkLabel(label, run.accessibility_label)}</a>`
  }

  /**
   * YouTube cuts long labels off with `...`, but keeps the whole text in the run's accessibility label,
   * e.g. `YouTube Channel Link: Full video title`.
   * @param {string} label the escaped visible label
   * @param {string | undefined} accessibilityLabel
   * @returns {string} the escaped full label, or the visible one if the accessibility label doesn't continue it
   */
  function getFullIconLinkLabel(label, accessibilityLabel) {
    const visibleStart = /^(.+?)\s*(?:\.\.\.|…)$/su.exec(label)?.[1]
    if (!visibleStart || !accessibilityLabel) {
      return label
    }

    // The visible label separates words with non-breaking spaces, the accessibility label with normal ones
    const normalizeSpaces = (/** @type {string} */ text) => text.replaceAll(/\s+/gu, ' ')
    const fullLabel = normalizeSpaces(escapeHTML(accessibilityLabel))
    const normalizedStart = normalizeSpaces(visibleStart)
    // The title follows the label's description, e.g. `YouTube Channel Link: `, so skip matches inside the description
    const titleStart = fullLabel.indexOf(`: ${normalizedStart}`)
    if (titleStart !== -1) {
      return fullLabel.slice(titleStart + 2).trim()
    }
    return fullLabel.startsWith(normalizedStart) ? fullLabel.trim() : label
  }

  /**
   * @param {Misc.TextRun} run
   * @param {string} text the run's escaped text
   * @returns {string}
   */
  function parseLocalYouTubeLink(run, text) {
    const url = `https://www.youtube.com${run.endpoint.metadata.url}`
    return parseLocalIconLink(run, text, url, '•') ?? url
  }

  /**
   * @param {(Misc.TextRun|Misc.EmojiRun)[]} runs
   * @param {number} emojiSize
   * @param {{looseChannelNameDetection: boolean}} options
   */
  function parseLocalTextRuns(runs, emojiSize = 16, options = { looseChannelNameDetection: false }) {
    if (!Array.isArray(runs)) {
      throw new Error('not an array of text runs')
    }

    const timestampRegex = /^(?:\d+:){1,2}\d+$/
    const spacesBeforeRegex = /^\s+/
    const spacesAfterRegex = /\s+$/
    const parsedRuns = []

    for (const run of runs) {
      // may contain HTML, so we need to escape it, as we don't render unwanted HTML
      // example: https://youtu.be/Hh_se2Zqsdk (see pinned comment)
      const text = escapeHTML(run.text)

      if (run instanceof Misc.EmojiRun) {
        const { emoji } = run

        // empty array if video creator removes a channel emoji so we ignore.
        // eg: pinned comment here https://youtu.be/v3wm83zoSSY
        if (emoji.image.length > 0) {
          let altText

          if (emoji.is_custom) {
            if (emoji.shortcuts.length > 0) {
              altText = emoji.shortcuts[0]
            } else if (emoji.search_terms.length > 0) {
              altText = emoji.search_terms.join(', ')
            } else {
              altText = 'Custom emoji'
            }
          } else {
            altText = text
          }

          // lazy load the emoji image so it doesn't delay rendering of the text
          // by defining a height and width, that space is reserved until the image is loaded
          // that way we avoid layout shifts when it loads
          parsedRuns.push(`<img src="${emoji.image[0].url}" alt="${altText}" width="${emojiSize}" height="${emojiSize}" loading="lazy" style="vertical-align: middle">`)
        }
      } else {
        const { bold, italics, strikethrough, endpoint } = run

        if (endpoint) {
          switch (endpoint.metadata.page_type) {
            case 'WEB_PAGE_TYPE_WATCH':
              // Android comments' timestamp links span the spaces around the time.
              if (timestampRegex.test(text.trim())) {
                parsedRuns.push(text)
              } else {
                parsedRuns.push(parseLocalYouTubeLink(run, text))
              }
              break
            case 'WEB_PAGE_TYPE_CHANNEL': {
              const mention = parseLocalIconLink(run, text, `https://www.youtube.com/channel/${endpoint.payload.browseId}`, '/')
              if (mention) {
                parsedRuns.push(mention)
                break
              }

              // Descriptions show channel mentions as a chip whose text is "/ @handle",
              // drop the leading slash so that only the @handle is displayed
              const linkText = text.trim().replace(/^\/\s*/, '')
              // In comments, mention can be `@Channel Name` (not handle, but name)
              if (CHANNEL_HANDLE_REGEX.test(linkText) || options.looseChannelNameDetection) {
                // Note that in regex `\s` must be used since the text contain non-default space (the half-width space char when we press spacebar)
                const spacesBefore = (spacesBeforeRegex.exec(text) || [''])[0]
                const spacesAfter = (spacesAfterRegex.exec(text) || [''])[0]
                parsedRuns.push(`${spacesBefore}<a href="https://www.youtube.com/channel/${endpoint.payload.browseId}">${linkText}</a>${spacesAfter}`)
              } else {
                parsedRuns.push(`https://www.youtube.com${endpoint.metadata.url}`)
              }
              break
            }
            case 'WEB_PAGE_TYPE_PLAYLIST':
            case 'WEB_PAGE_TYPE_SHORTS':
              parsedRuns.push(parseLocalYouTubeLink(run, text))
              break
            case 'WEB_PAGE_TYPE_BROWSE':
              parsedRuns.push(`<a href="https://www.youtube.com${endpoint.metadata.url}">${text}</a>`)
              break
            case 'WEB_PAGE_TYPE_UNKNOWN':
            default: {
              const url = new URL((endpoint.dialog?.type === 'ConfirmDialog' && endpoint.dialog.confirm_button.endpoint.payload.url) || endpoint.payload.url)
              if (url.hostname === 'www.youtube.com' && url.pathname === '/redirect' && url.searchParams.has('q')) {
                // remove utm tracking parameters
                const realURLStr = url.searchParams.get('q')
                const realURL = new URL(realURLStr)
                let urlChanged = false

                TRACKING_PARAM_NAMES.forEach((paramName) => {
                  if (!realURL.searchParams.has(paramName)) { return }

                  realURL.searchParams.delete(paramName)
                  urlChanged = true
                })

                // `searchParams.delete` changes query string unnecessarily
                // Using original unless there is any change
                const cleanedUrl = urlChanged ? realURL.toString() : realURLStr
                parsedRuns.push(parseLocalIconLink(run, text, cleanedUrl, '/') ?? cleanedUrl)
              } else {
                // this is probably a special YouTube URL like http://www.youtube.com/approachingnirvana
                parsedRuns.push(parseLocalIconLink(run, text, endpoint.payload.url, '/') ?? endpoint.payload.url)
              }
              break
            }
          }
        } else {
          let formattedText = text
          if (bold) {
            formattedText = `<b>${formattedText}</b>`
          }

          if (italics) {
            formattedText = `<i>${formattedText}</i>`
          }

          if (strikethrough) {
            formattedText = `<s>${formattedText}</s>`
          }

          parsedRuns.push(formattedText)
        }
      }
    }

    return parsedRuns.join('')
  }

  /**
   * @param {string} text
   */
  function parseLocalSubscriberCount(text) {
    return parseCompactNumber(text) ?? extractNumberFromString(text)
  }

  /**
   * Extracts the video and channel counts from a hashtag page header,
   * e.g. "47M videos • 5.6M channels"
   * @param {YTNodes.HashtagHeader | YTNodes.PageHeader | undefined} header
   * @returns {{ videoCount: number | null, channelCount: number | null }}
   */
  function parseLocalHashtagHeader(header) {
    const counts = { videoCount: null, channelCount: null }

    let texts
    if (header?.type === 'PageHeader') {
      texts = header.content?.metadata?.metadata_rows
        .flatMap(row => row.metadata_parts ?? [])
        .map(part => part.text?.text)
    } else if (header?.type === 'HashtagHeader') {
      texts = [header.hashtag_info?.text]
    }

    const segments = (texts ?? []).flatMap(text => text?.split('•') ?? [])
    for (const [index, segment] of segments.entries()) {
      // Other languages translate "videos" and "channels", but keep their order
      const key = /video/i.test(segment) ? 'videoCount' : /channel/i.test(segment) ? 'channelCount' : ['videoCount', 'channelCount'][index] ?? null
      const count = key && parseLocalSubscriberCount(segment)

      if (Number.isFinite(count)) {
        counts[key] = count
      }
    }

    return counts
  }

  /**
   * Parse the community posts on a channel posts tab or post page
   * @param {import('youtubei.js').Mixins.Feed} feed
   * @param {import('youtubei.js').Mixins.Feed} [channelPage] the channel page, when `feed` is a continuation
   */
  function parseLocalCommunityPosts(feed, channelPage = feed) {
    // `feed.posts` is grouped by post type and also lists the original post inside each SharedPost,
    // so read the post threads to keep the page order and skip the nested original posts.
    const posts = feed.memo.getType(YTNodes.BackstagePostThread)
      .map(thread => thread.post)
      .filter(post => post != null)
      .map(parseLocalCommunityPost)

    // Posts carry the channel's translated name, like the header.
    const channelId = channelPage?.metadata?.external_id
    const originalName = preferOriginalChannelNames() && channelId ? getOriginalChannelProfile(channelPage.page?.microformat).name : undefined
    if (originalName) {
      for (const post of posts) {
        if (post.authorId === channelId) post.author = originalName
      }
    }
    return posts
  }

  /**
   * Parse community post
   * @param {import('youtubei.js').YTNodes.BackstagePost | import('youtubei.js').YTNodes.SharedPost} post
   */
  function parseLocalCommunityPost(post) {
    if (post.type === 'SharedPost') {
      return {
        postText: parseLocalPostText(post.content),
        postId: post.id,
        authorThumbnails: fixProtocolRelativeThumbnails(post.thumbnail),
        publishedTime: calculatePublishedDate(post.published.text),
        // YouTube only shows likes and comments on the original post
        voteCount: null,
        postContent: {
          type: 'sharedPost',
          // `original_post` is null if it was deleted
          content: post.original_post ? parseLocalCommunityPost(post.original_post) : null
        },
        commentCount: null,
        authorId: post.author.id,
        author: post.author.name,
        type: 'community'
      }
    }

    let replyCount = post.action_buttons?.reply_button?.text ?? null
    if (replyCount !== null) {
      replyCount = parseLocalSubscriberCount(post?.action_buttons.reply_button.text)
    }

    return {
      postText: parseLocalPostText(post.content),
      postId: post.id,
      authorThumbnails: fixProtocolRelativeThumbnails(post.author.thumbnails),
      publishedTime: calculatePublishedDate(post.published.text),
      // YouTube hides the vote/like count on posts when it is zero
      voteCount: post.vote_count ? parseLocalSubscriberCount(post.vote_count.text) : 0,
      postContent: parseLocalAttachment(post.attachment),
      commentCount: replyCount,
      authorId: post.author.id,
      author: post.author.name,
      type: 'community'
    }
  }

  /**
   * @param {import('youtubei.js').Misc.Text} content
   */
  function parseLocalPostText(content) {
    return content.isEmpty() ? '' : Autolinker.link(parseLocalTextRuns(content.runs, 16, { looseChannelNameDetection: true }))
  }

  /**
   * @param {import('youtubei.js').Misc.Thumbnail[]} thumbnails
   */
  function fixProtocolRelativeThumbnails(thumbnails) {
    thumbnails.forEach((thumbnail) => {
      if (thumbnail.url.startsWith('//')) {
        thumbnail.url = 'https:' + thumbnail.url
      }
    })

    return thumbnails
  }

  function parseLocalAttachment(attachment) {
    if (!attachment) {
      return null
    }
    // image post
    if (attachment.type === 'BackstageImage') {
      return {
        type: 'image',
        content: attachment.image
      }
    } else if (attachment.type === 'Video') {
      const parsedVideo = parseLocalListVideo(attachment)
      if (parsedVideo == null) return null

      return {
        type: 'video',
        content: parsedVideo
      }
    } else if (attachment.type === 'Playlist') {
      return {
        type: 'playlist',
        content: parseLocalListPlaylist(attachment)
      }
    } else if (attachment.type === 'PostMultiImage') {
      return {
        type: 'multiImage',
        content: attachment.images.map(thumbnail => thumbnail.image)
      }
    } else if (attachment.type === 'Poll') {
      return {
        type: 'poll',
        totalVotes: parseLocalSubscriberCount(attachment.total_votes.text) ?? 0,
        content: attachment.choices.map(choice => {
          return {
            text: choice.text.text,
            image: choice.image
          }
        })
      }
    } else if (attachment.type === 'Quiz') {
      return {
        type: 'quiz',
        totalVotes: parseLocalSubscriberCount(attachment.total_votes.text) ?? 0,
        content: Object.values(attachment.choices).map(choice => {
          return {
            text: choice.text.text,
            isCorrect: choice.is_correct,
            explanation: choice.explanation?.text || null,
            image: choice.image
          }
        })
      }
    } else {
      console.error(`Unknown Local community post type: ${attachment.type}`)
      console.error(attachment)
    }
  }

  /** Parse native background HTTP results without making new network requests. */
  function normalizeLocalSubscriptionFeed(feedType, payload, channelId, timestamp = Date.now()) {
    const { data } = payload
    let entries
    if (payload.backgroundFormat === 'localPlaylist') {
      entries = parseLocalPlaylistVideos(new YT.Playlist(null, { data }).items, channelId)
    } else {
      const channel = new YT.Channel(null, { data })
      const { name } = parseLocalChannelHeader(channel, true)
      const suffix = { videos: '/videos', shorts: '/shorts', live: '/streams', posts: '/posts' }[feedType]
      if (!channel.current_tab?.endpoint.metadata.url?.endsWith(suffix)) return []
      const page = payload.continuation ? new Mixins.Feed(null, { data: payload.continuation }) : channel
      entries = feedType === 'shorts'
        ? parseLocalChannelShorts(channel.videos, channelId, name)
        : feedType === 'posts' ? parseLocalCommunityPosts(channel) : parseLocalChannelVideos(page.videos, channelId, name)
    }
    // Channel and playlist pages express publication dates relative to the fetch time.
    const elapsed = Math.max(0, Date.now() - timestamp)
    for (const entry of entries) {
      if (Number.isFinite(entry.published) && !entry.isUpcoming) entry.published -= elapsed
      if (Number.isFinite(entry.publishedTime)) entry.publishedTime -= elapsed
      const originalPost = entry.postContent?.type === 'sharedPost' ? entry.postContent.content : null
      if (Number.isFinite(originalPost?.publishedTime)) originalPost.publishedTime -= elapsed
    }
    return entries
  }

  return {
    normalizeLocalSubscriptionFeed,
    parseLocalPlaylistVideos,
    parseLocalPlaylistVideo,
    parseLockupView,
    parseLocalSubscriberCount,
    parseLocalHashtagHeader,
    parseLocalChannelHeader,
    parseLocalChannelShorts,
    parseShort,
    parseLocalCommunityPosts,
    parseLocalCommunityPost,
    parseLocalTextRuns,
    parseLocalListVideo,
    parseLocalListPlaylist,
    parseLocalListPlaylists,
    parseLocalChannelVideos,
    parseLocalChannelCollaborations
  }
}
