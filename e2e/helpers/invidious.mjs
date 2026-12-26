/**
 * An Invidious channel response without content, with the given fields. The
 * channel's video, playlist and post endpoints can answer with it too.
 */
export const invidiousChannel = overrides => ({
  author: 'Channel',
  authorThumbnails: [],
  authorBanners: [],
  description: '',
  subCount: 0,
  totalViews: 0,
  joined: 0,
  tabs: ['videos'],
  relatedChannels: [],
  videos: [],
  latestVideos: [],
  playlists: [],
  comments: [],
  ...overrides
})

/** An Invidious video response without streams, with the given fields. */
export const invidiousVideo = overrides => ({
  viewCount: 1,
  paid: false,
  subCountText: '1',
  likeCount: 1,
  dislikeCount: 0,
  genre: 'Entertainment',
  keywords: [],
  author: 'Test Channel',
  authorId: 'UC-test-channel-id',
  authorThumbnails: [],
  description: '',
  descriptionHtml: '',
  published: 1_700_000_000,
  recommendedVideos: [],
  liveNow: false,
  premiereTimestamp: 0,
  isFamilyFriendly: true,
  isPostLiveDvr: false,
  isListed: true,
  captions: [],
  formatStreams: [],
  adaptiveFormats: [],
  videoThumbnails: [{ url: '/vi/jNQXAC9IVRw/hqdefault.jpg', width: 480, height: 360 }],
  ...overrides
})
