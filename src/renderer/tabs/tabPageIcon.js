import { getLocalFileId } from '../../localFiles.js'

const PAGE_ICONS = [
  [/^\/home(?:\/|$)/, ['fas', 'house']],
  [/^\/$|^\/subscriptions(?:\/|$)/, ['fas', 'subscriptions']],
  [/^\/subscribedchannels(?:\/|$)/, ['fas', 'user-check']],
  [/^\/trending(?:\/|$)/, ['fas', 'fire']],
  [/^\/popular(?:\/|$)/, ['fas', 'users']],
  [/^\/(?:userplaylists|playlist)(?:\/|$)/, ['far', 'bookmark']],
  [/^\/history(?:\/|$)/, ['fas', 'clock-rotate-left']],
  [/^\/stats(?:\/|$)/, ['fas', 'chart-line']],
  [/^\/removed-videos(?:\/|$)/, ['fas', 'link-slash']],
  [/^\/notes(?:\/|$)/, ['fas', 'note-sticky']],
  [/^\/search(?:\/|$)/, ['fas', 'magnifying-glass']],
  [/^\/(?:external-)?channel(?:\/|$)/, ['fas', 'circle-user']],
  [/^\/external-playlist(?:\/|$)/, ['far', 'bookmark']],
  [/^\/external-category(?:\/|$)/, ['fas', 'gamepad']],
  [/^\/twitch(?:\/|$)/, ['fab', 'twitch']],
  [/^\/hashtag(?:\/|$)/, ['fas', 'hashtag']],
  [/^\/post(?:\/|$)/, ['fas', 'comment']],
  [/^\/watch(?:\/|$)/, ['fas', 'clapperboard']],
]

const EXTERNAL_MEDIA_PLATFORMS = [
  ['twitch.tv', 'twitch'],
  ['vimeo.com', 'vimeo'],
  ['dailymotion.com', 'dailymotion'],
  ['soundcloud.com', 'soundcloud'],
  ['bandcamp.com', 'bandcamp'],
  ['bilibili.com', 'bilibili'],
  ['odysee.com', 'odysee'],
  ['rumble.com', 'rumble'],
  ['media.ccc.de', 'ccc'],
  ['archive.org', 'internetarchive'],
  ['mixcloud.com', 'mixcloud'],
  ['kick.com', 'kick'],
  ['nicovideo.jp', 'niconico'],
  ['nico.ms', 'niconico'],
  ['tiktok.com', 'tiktok'],
  ['instagram.com', 'instagram'],
  ['x.com', 'x'],
  ['twitter.com', 'twitter'],
  ['facebook.com', 'facebook'],
  ['reddit.com', 'reddit'],
  ['crunchyroll.com', 'crunchyroll']
]

export function getExternalMediaUrl(tab) {
  const fullPath = tab.route?.fullPath ?? tab.url?.split('#')[1]
  const mediaUrl = tab.route?.query?.url ?? URL.parse(fullPath, 'https://opentubex.invalid')?.searchParams.get('url')
  const url = URL.parse(mediaUrl)
  return url?.protocol === 'https:' || url?.protocol === 'http:' ? url : null
}

export function getExternalMediaPlatformIcon(tab) {
  const hostname = getExternalMediaUrl(tab)?.hostname.toLowerCase().replace(/\.$/, '')
  const platform = EXTERNAL_MEDIA_PLATFORMS.find(([domain]) => hostname === domain || hostname?.endsWith(`.${domain}`))?.[1]
  return platform ? ['fab', platform] : null
}

export function getTabPageIcon(tab) {
  const path = tab?.route?.path ?? ''
  if (/^\/external-media(?:\/|$)/.test(path)) {
    if (getLocalFileId(tab.route.query?.url) !== null) return ['fas', 'file-video']
    return getExternalMediaPlatformIcon(tab) ?? ['fas', 'globe']
  }
  return PAGE_ICONS.find(([pattern]) => pattern.test(path))?.[1] ?? null
}
