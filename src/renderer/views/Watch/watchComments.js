/**
 * @param {{ isLive: boolean, isPremiere: boolean, hideComments: boolean, localFilePlayback?: boolean, channelId?: string, downloadedPlaybackWithoutMetadata?: boolean, isOffline?: boolean, commentsLoaded?: boolean, nonRetryablePlaybackError?: string | null, playabilityStatus?: string }} state
 */
export function areCommentsAvailable({ isLive, isPremiere, hideComments, localFilePlayback, channelId, downloadedPlaybackWithoutMetadata, isOffline, commentsLoaded, nonRetryablePlaybackError, playabilityStatus }) {
  return (!isOffline || commentsLoaded === true) && !downloadedPlaybackWithoutMetadata && (!isLive || isPremiere) && !hideComments && !(localFilePlayback && !channelId) &&
    // YouTube shows signed-out viewers no comments for private videos, nor
    // any for videos it refuses with an error, such as removed ones
    nonRetryablePlaybackError !== 'private' && playabilityStatus !== 'ERROR'
}
