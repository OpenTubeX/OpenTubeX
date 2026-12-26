import { getPlatform } from '../../platforms/index'
import { getPlatformChannelKey } from '../../platforms/routes'

/**
 * The key that remembers the settings of a channel on another platform. Its
 * ID comes from the channel's address, which is all that media pages know
 * about their creator without another request.
 * @param {{ platform: string, id: string, url?: string }} channel
 * @returns {string}
 */
export function getPlatformChannelPreferenceKey(channel) {
  const id = (channel.url && getPlatform(channel.platform)?.parseChannelUrl(channel.url)) || channel.id
  return getPlatformChannelKey({ platform: channel.platform, id })
}
