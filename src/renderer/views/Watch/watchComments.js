/**
 * @param {{ isLive: boolean, isPremiere: boolean, hideComments: boolean, localFilePlayback?: boolean, channelId?: string, downloadedPlaybackWithoutMetadata?: boolean, isOffline?: boolean, commentsLoaded?: boolean, nonRetryablePlaybackError?: string | null }} state
 */
export function areCommentsAvailable({ isLive, isPremiere, hideComments, localFilePlayback, channelId, downloadedPlaybackWithoutMetadata, isOffline, commentsLoaded, nonRetryablePlaybackError }) {
  return (!isOffline || commentsLoaded === true) && !downloadedPlaybackWithoutMetadata && (!isLive || isPremiere) && !hideComments && !(localFilePlayback && !channelId) &&
    // YouTube shows signed-out viewers no comments for private videos
    nonRetryablePlaybackError !== 'private'
}
