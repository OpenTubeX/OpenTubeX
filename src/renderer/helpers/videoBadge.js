/**
 * What the duration badge on a video's thumbnail shows instead of its length.
 * Lists leave out the length of live streams, so a video without one is live.
 * @param {object} video
 */
export function getVideoBadgeState(video) {
  const isStation = video.isStation === true
  const isLive = !isStation && Boolean(video.isLive || video.liveNow || video.lengthSeconds === undefined)
  return {
    isStation,
    isLive,
    isPremiere: video.isPremiere === true || (isLive && video.premiereTimestamp > 0),
    isUpcoming: Boolean(video.isUpcoming || video.premiere)
  }
}
