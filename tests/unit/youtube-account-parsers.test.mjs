import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  commentActionParams,
  createCommentParams,
  createPostCommentsContinuation,
  createPostPageParams,
  createVideoCommentsContinuation,
  getPostPageChannelId,
  createReplyParams,
  isCommentActionSuccessful,
  parseAccountProfiles,
  parseChannelPostRatings,
  parseCommentRatingsPage,
  parseCreatedComment,
  parseHomeFeed,
  parseOwnedPlaylistIds,
  parsePlaylistLibrary,
  parsePlaylistPage,
  parsePollResults,
  parseSearchPage,
  parseSubscribedChannels,
  parseVideoRating,
  parseWatchHistoryPage,
  parseWatchHistoryUrl,
  pollVoteParams,
  postRatingParams,
  updateCommentParams
} from '../../src/renderer/helpers/api/youtube-account-parsers.js'
import { createLocalFeedParsers } from '../../src/renderer/helpers/api/local-feed-parsers.js'
import { applyYouTubeUserAgent, YOUTUBE_USER_AGENTS } from '../../src/youTubeUserAgent.js'

const decodeParams = params => [...Buffer.from(decodeURIComponent(params), 'base64')]
const bytes = text => [...Buffer.from(text)]

// The TV app encodes the channel of a Subscriptions tab as {49: {1: channelId}}.
const channelTabParams = channelId => encodeURIComponent(
  Buffer.from([0x8a, 0x03, channelId.length + 2, 0x0a, channelId.length, ...bytes(channelId)]).toString('base64')
)
const channelTab = (title, channelId) => ({
  tabRenderer: {
    title,
    endpoint: { browseEndpoint: { browseId: 'FEsubscriptions', params: channelTabParams(channelId) } },
    thumbnail: {
      thumbnails: [
        { url: `//yt3.example.com/${channelId}=s48`, width: 48, height: 48 },
        { url: `//yt3.example.com/${channelId}=s176`, width: 176, height: 176 }
      ]
    }
  }
})

const tile = ({ videoId, title, lines = [], duration, style = 'DEFAULT', icon, contentType = 'TILE_CONTENT_TYPE_VIDEO', onSelectCommand = { watchEndpoint: { videoId } } }) => ({
  tileRenderer: {
    contentId: videoId,
    contentType,
    header: {
      tileHeaderRenderer: {
        thumbnailOverlays: duration === undefined
          ? []
          : [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: duration }, style, ...(icon && { icon: { iconType: icon } }) } }]
      }
    },
    metadata: {
      tileMetadataRenderer: {
        title: { simpleText: title },
        lines: lines.map(items => ({ lineRenderer: { items: items.map(item => ({ lineItemRenderer: item })) } }))
      }
    },
    onSelectCommand
  }
})
const shelf = (...items) => ({ shelfRenderer: { content: { horizontalListRenderer: { items } } } })

test('lists the Google account channel first, then its brand accounts', () => {
  const accountItem = ({ name, handle, pageId, selected = false, disabled = false }) => ({
    accountItem: {
      accountName: { simpleText: name },
      channelHandle: { simpleText: handle },
      accountPhoto: { thumbnails: [{ url: `https://yt3.example.com/${handle}=s88`, width: 88 }, { url: `https://yt3.example.com/${handle}=s216`, width: 216 }] },
      isSelected: selected,
      isDisabled: disabled,
      serviceEndpoint: {
        selectActiveIdentityEndpoint: {
          supportedTokens: [
            { accountStateToken: { hasChannel: true } },
            ...(pageId ? [{ pageIdToken: { pageId } }] : [])
          ]
        }
      }
    }
  })
  const response = selectedPageId => ({
    contents: [{
      accountSectionListRenderer: {
        contents: [{
          accountItemSectionRenderer: {
            contents: [
              accountItem({ name: 'Brand Channel', handle: '@brandchannel', pageId: '111', selected: selectedPageId === '111' }),
              accountItem({ name: 'Disabled Channel', handle: '@disabledchannel', pageId: '222', disabled: true }),
              accountItem({ name: 'Example Viewer', handle: '@exampleviewer', pageId: null, selected: selectedPageId === null })
            ]
          }
        }]
      }
    }]
  })

  assert.deepEqual(parseAccountProfiles(response(null)), {
    profiles: [
      { name: 'Example Viewer', handle: '@exampleviewer', thumbnail: 'https://yt3.example.com/@exampleviewer=s216', pageId: null },
      { name: 'Brand Channel', handle: '@brandchannel', thumbnail: 'https://yt3.example.com/@brandchannel=s216', pageId: '111' }
    ],
    selectedPageId: null
  })
  assert.equal(parseAccountProfiles(response('111')).selectedPageId, '111')
})

test('lists each subscribed channel once from the TV Subscriptions tabs', () => {
  const channels = parseSubscribedChannels({
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSecondaryNavRenderer: {
            sections: [{
              tvSecondaryNavSectionRenderer: {
                tabs: [
                  { tabRenderer: { title: 'All', endpoint: { browseEndpoint: { browseId: 'FEsubscriptions' } } } },
                  channelTab('Second Channel', 'UCbbbbbbbbbbbbbbbbbbbbbb'),
                  channelTab('First Channel', 'UCaaaaaaaaaaaaaaaaaa-_aa'),
                  { tabRenderer: { title: 'A-Z' } },
                  channelTab('First Channel', 'UCaaaaaaaaaaaaaaaaaa-_aa'),
                  channelTab('Second Channel', 'UCbbbbbbbbbbbbbbbbbbbbbb')
                ]
              }
            }]
          }
        }
      }
    }
  })

  assert.deepEqual(channels, [
    { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Second Channel', thumbnail: 'https://yt3.example.com/UCbbbbbbbbbbbbbbbbbbbbbb=s176' },
    { id: 'UCaaaaaaaaaaaaaaaaaa-_aa', name: 'First Channel', thumbnail: 'https://yt3.example.com/UCaaaaaaaaaaaaaaaaaa-_aa=s176' }
  ])
  // Sync would unsubscribe from everything if an unreadable page counted as empty.
  assert.throws(() => parseSubscribedChannels({ contents: {} }))
  // Or from the channels on later pages if it read only the first.
  assert.throws(() => parseSubscribedChannels({
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSecondaryNavRenderer: {
            sections: [{
              tvSecondaryNavSectionRenderer: {
                tabs: [channelTab('First Channel', 'UCaaaaaaaaaaaaaaaaaa-_aa')],
                continuations: [{ nextContinuationData: { continuation: 'next' } }]
              }
            }]
          }
        }
      }
    }
  }))
})

const playlistTile = (playlistId, title, count, thumbnail) => ({
  tileRenderer: {
    contentId: playlistId,
    contentType: 'TILE_CONTENT_TYPE_PLAYLIST',
    header: {
      tileHeaderRenderer: {
        thumbnail: { thumbnails: [{ url: `${thumbnail}?sqp=signed`, width: 480 }] },
        thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { runs: count } } }]
      }
    },
    metadata: { tileMetadataRenderer: { title: { simpleText: title } } }
  }
})

test('reads the account playlists and their changes from the TV playlist list', () => {
  const firstPage = parsePlaylistLibrary({
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              gridRenderer: {
                items: [
                  playlistTile('WL', 'Watch later', [{ text: 'No videos' }], 'https://i.example.com/none.jpg'),
                  playlistTile('PLexample', 'Example', [{ text: '1,234', bold: true }, { text: ' videos' }], 'https://i.example.com/first.jpg')
                ],
                continuations: [{ nextContinuationData: { continuation: 'next' } }]
              }
            }
          }
        }
      }
    }
  })
  assert.deepEqual(firstPage, {
    playlists: [
      { playlistId: 'WL', title: 'Watch later', videoCount: 0, signature: 'No videos\nhttps://i.example.com/none.jpg' },
      { playlistId: 'PLexample', title: 'Example', videoCount: 1234, signature: '1,234 videos\nhttps://i.example.com/first.jpg' }
    ],
    continuation: 'next'
  })

  const nextPage = parsePlaylistLibrary({
    continuationContents: {
      tvSurfaceContentContinuation: { content: { gridRenderer: { items: [playlistTile('LL', 'Liked videos', [{ text: '3 videos' }], 'https://i.example.com/liked.jpg')] } } }
    }
  })
  assert.deepEqual(nextPage.playlists.map(playlist => playlist.playlistId), ['LL'])
  assert.equal(nextPage.continuation, null)
  // Sync would remove every playlist if an unreadable list counted as empty.
  assert.throws(() => parsePlaylistLibrary({ contents: {} }))
})

test('only playlists in the TV add to playlist dialog belong to the account', () => {
  const option = playlistId => ({ playlistAddToOptionRenderer: { playlistId } })
  assert.deepEqual(parseOwnedPlaylistIds({ contents: [{ addToPlaylistRenderer: { playlists: [option('WL'), option('PLown')] } }] }), new Set(['WL', 'PLown']))
  assert.throws(() => parseOwnedPlaylistIds({ contents: [] }))
  // Watch later is always there, so an empty dialog is a page sync cannot read.
  assert.throws(() => parseOwnedPlaylistIds({ contents: [{ addToPlaylistRenderer: { playlists: [] } }] }))
})

test('reads playlist entries with the IDs that edits need from TV playlist pages', () => {
  const entry = (videoId, setVideoId) => {
    const { tileRenderer } = tile({
      videoId,
      title: `Video ${videoId}`,
      lines: [
        [{ text: { runs: [{ text: 'Example Channel', navigationEndpoint: { browseEndpoint: { browseId: 'UCcccccccccccccccccccccc' } } }] } }],
        [{ text: { simpleText: '12 views' } }]
      ],
      duration: '1:05'
    })
    tileRenderer.onLongPressCommand = {
      showMenuCommand: {
        menu: {
          menuRenderer: {
            items: [
              { menuServiceItemRenderer: { serviceEndpoint: { playlistEditEndpoint: { actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }] } } } },
              { menuServiceItemRenderer: { serviceEndpoint: { playlistEditEndpoint: { actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId }] } } } }
            ]
          }
        }
      }
    }
    return { tileRenderer }
  }

  const firstPage = parsePlaylistPage({
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              twoColumnRenderer: {
                leftColumn: { entityMetadataRenderer: { title: { simpleText: 'Example ' } } },
                rightColumn: {
                  playlistVideoListRenderer: {
                    contents: [entry('video000001', 'SET1')],
                    continuations: [{ nextContinuationData: { continuation: 'more' } }]
                  }
                }
              }
            }
          }
        }
      }
    }
  })
  assert.equal(firstPage.title, 'Example')
  // Neither a description nor an empty one, so the saved one stays.
  assert.equal(firstPage.description, null)
  assert.equal(firstPage.continuation, 'more')
  assert.deepEqual(firstPage.videos, [{
    videoId: 'video000001',
    setVideoId: 'SET1',
    title: 'Video video000001',
    author: 'Example Channel',
    authorId: 'UCcccccccccccccccccccccc',
    lengthSeconds: 65,
    published: null,
    viewCount: 12
  }])

  const nextPage = parsePlaylistPage({ continuationContents: { playlistVideoListContinuation: { contents: [entry('video000002', 'SET2')] } } })
  assert.deepEqual(nextPage.videos.map(video => video.setVideoId), ['SET2'])
  assert.equal(nextPage.title, null)
  assert.equal(nextPage.description, null)

  const page = leftColumn => ({ contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { content: { twoColumnRenderer: { leftColumn } } } } } } })
  const informationButton = text => ({
    buttonRenderer: {
      icon: { iconType: 'INFO_OUTLINE' },
      command: {
        openPopupAction: {
          popup: {
            overlaySectionRenderer: {
              overlay: {
                overlayTwoPanelRenderer: {
                  actionPanel: {
                    overlayPanelRenderer: {
                      header: { overlayPanelHeaderRenderer: { title: { simpleText: 'Example' } } },
                      content: { scrollPaneRenderer: { content: { scrollPaneItemListRenderer: { items: [{ overlayMessageRenderer: { subtitle: { simpleText: text } } }] } } } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  })
  const described = parsePlaylistPage(page({
    entityMetadataRenderer: { title: { simpleText: 'Example' }, buttons: [informationButton('First line\nSecond line'), { buttonRenderer: { text: { simpleText: 'Repeat' } } }] }
  }))
  assert.equal(described.description, 'First line\nSecond line')
  const undescribed = parsePlaylistPage(page({ entityMetadataRenderer: { title: { simpleText: 'Example' }, description: {}, buttons: [] } }))
  assert.equal(undescribed.description, '')

  // An empty playlist has no list at all, which is different from an unreadable page.
  const empty = parsePlaylistPage({ contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { content: { twoColumnRenderer: { leftColumn: {} } } } } } } })
  assert.deepEqual(empty.videos, [])
  assert.throws(() => parsePlaylistPage({ contents: {} }))
})

test('reads videos and the next page from TV Home shelves', () => {
  const firstPage = parseHomeFeed({
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              sectionListRenderer: {
                contents: [
                  shelf(
                    tile({
                      videoId: 'video000001',
                      title: 'Example video',
                      duration: '1:02:03',
                      lines: [
                        [{ text: { runs: [{ text: 'Example Channel' }] } }],
                        [
                          { badge: { metadataBadgeRenderer: { label: '4K' } } },
                          { text: { simpleText: '1.5K views' } },
                          { text: { simpleText: '•' } },
                          { text: { simpleText: '3 days ago' } }
                        ]
                      ]
                    }),
                    tile({
                      videoId: 'video000002',
                      title: 'Live video',
                      duration: 'LIVE',
                      style: 'LIVE',
                      // A channel name that looks like an abbreviated count
                      lines: [[{ text: { simpleText: '71K' } }], [{ text: { simpleText: '20 watching' } }]]
                    }),
                    { adSlotRenderer: {} },
                    tile({ videoId: 'playlist001', title: 'Not a video', contentType: 'TILE_CONTENT_TYPE_PLAYLIST' })
                  ),
                  shelf(
                    // Home tiles have the channel, views and date on one line
                    tile({
                      videoId: 'music000001',
                      title: 'Example song',
                      duration: '3:21',
                      icon: 'AUDIO',
                      lines: [[
                        { text: { simpleText: 'Example Artist' } },
                        { text: { simpleText: '   ' } },
                        { icon: { iconType: 'PLAY_ARROW_OUTLINED' } },
                        { text: { simpleText: '121K' } },
                        { text: { simpleText: '   ' } },
                        { text: { simpleText: '2d ago' } }
                      ]]
                    }),
                    // Music starts a radio mix of the video
                    tile({
                      videoId: 'music000002',
                      title: 'Example music video',
                      duration: '4:05',
                      // A channel named like a count, and a line with only a badge
                      lines: [
                        [{ text: { simpleText: '71K' } }, { text: { simpleText: '24M' } }, { text: { simpleText: '8y ago' } }],
                        [{ badge: { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_SIMPLE' } } }]
                      ],
                      onSelectCommand: {
                        commandExecutorCommand: {
                          commands: [
                            { watchEndpoint: { videoId: 'music000002', playlistId: 'RDmusic000002' } },
                            { feedbackEndpoint: { uiActions: { hideEnclosingContainer: true } } }
                          ]
                        }
                      }
                    })
                  ),
                  { feedNudgeRenderer: {} },
                  shelf(tile({ videoId: 'short000001', title: 'Example short', contentType: 'TILE_CONTENT_TYPE_SHORTS' }))
                ],
                continuations: [{ nextContinuationData: { continuation: 'next-page' } }]
              }
            }
          }
        }
      }
    }
  })

  assert.equal(firstPage.continuation, 'next-page')
  assert.deepEqual(firstPage.videos.map(video => video.videoId), ['video000001', 'video000002', 'music000001', 'music000002', 'short000001'])
  assert.deepEqual(firstPage.videos.filter(video => video.isMusic).map(video => video.videoId), ['music000001', 'music000002'])

  const [video, live, song, musicVideo, short] = firstPage.videos
  assert.equal(song.lengthSeconds, 201)
  assert.equal(song.author, 'Example Artist')
  assert.equal(song.viewCount, 121000)
  assert.ok(Math.abs(song.published - (Date.now() - 2 * 86400000)) < 60000)
  assert.equal(musicVideo.lengthSeconds, 245)
  assert.equal(musicVideo.author, '71K')
  assert.equal(musicVideo.viewCount, 24000000)
  assert.equal(video.title, 'Example video')
  assert.equal(video.author, 'Example Channel')
  assert.equal(video.viewCount, 1500)
  assert.equal(video.lengthSeconds, 3723)
  assert.equal(video.is4k, true)
  assert.ok(Math.abs(video.published - (Date.now() - 3 * 86400000)) < 60000)
  assert.equal(live.liveNow, true)
  assert.equal(live.author, '71K')
  assert.equal(live.lengthSeconds, '')
  assert.equal(live.viewCount, 20)
  assert.equal(short.isShort, true)

  const nextPage = parseHomeFeed({
    continuationContents: {
      sectionListContinuation: {
        contents: [shelf(tile({ videoId: 'video000003', title: 'Next page video' }))]
      }
    }
  })
  assert.deepEqual(nextPage.videos.map(video => video.videoId), ['video000003'])
  assert.equal(nextPage.continuation, null)
})

test('reads the account rating of a video from the TV watch page', () => {
  const button = likeStatus => ({ button: { likeButtonRenderer: { likeStatus } } })
  const toggle = { button: { toggleButtonRenderer: { isToggled: false } } }

  assert.equal(parseVideoRating({ transportControls: { transportControlsRenderer: { buttons: [toggle, button('DISLIKE')] } } }), 'DISLIKE')
  assert.equal(parseVideoRating({
    frameworkUpdates: { entityBatchUpdate: { mutations: [{ payload: {} }, { payload: { likeStatusEntity: { likeStatus: 'LIKE' } } }] } }
  }), 'LIKE')
  assert.equal(parseVideoRating({}), null)
})

test('reads the account ratings of comments, replies, and posts from TV pages', () => {
  const replyPanel = continuation => ({
    showEngagementPanelEndpoint: {
      engagementPanel: {
        engagementPanelSectionListRenderer: {
          content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { continuations: [{ reloadContinuationData: { continuation } }] } }] } }
        }
      }
    }
  })
  const comment = (commentId, voteStatus, replies) => ({
    commentId, voteStatus, isLiked: voteStatus === 'LIKE', ...(replies ? { detailViewEndpoint: replyPanel(replies) } : {})
  })
  const page = parseCommentRatingsPage({
    continuationContents: {
      itemSectionContinuation: {
        contents: [
          { handoffInstructionRenderer: {} },
          { commentThreadRenderer: { comment: { commentRenderer: comment('Ugliked', 'LIKE', 'replies-of-liked') } } },
          { commentThreadRenderer: { comment: { commentRenderer: comment('Ugdisliked', 'DISLIKE') } } },
          { commentThreadRenderer: { comment: { commentRenderer: comment('Ugnone', 'INDIFFERENT') } } },
          // Without a status, the page says nothing about its rating.
          { commentThreadRenderer: { comment: { commentRenderer: comment('Ugunknown') } } }
        ],
        continuations: [{ nextContinuationData: { continuation: 'next-page' } }]
      }
    }
  })
  assert.deepEqual(page, {
    ratings: [['Ugliked', 'LIKE'], ['Ugdisliked', 'DISLIKE'], ['Ugnone', null]],
    continuation: 'next-page',
    replyContinuations: [['Ugliked', 'replies-of-liked']]
  })

  // A page of replies starts with the comment they reply to, and its replies have none of their own.
  const replies = parseCommentRatingsPage({
    continuationContents: {
      itemSectionContinuation: {
        contents: [
          { commentRenderer: comment('Ugliked', 'LIKE') },
          { commentThreadRenderer: { comment: { commentRenderer: comment('Ugliked.reply', 'LIKE', 'nested') } } }
        ]
      }
    }
  })
  assert.deepEqual(replies, { ratings: [['Ugliked', 'LIKE'], ['Ugliked.reply', 'LIKE']], continuation: null, replyContinuations: [] })

  const post = (postId, voteStatus) => ({ postRenderer: { postId, voteStatus } })
  assert.deepEqual(parseChannelPostRatings({
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSurfaceContentRenderer: {
            content: {
              sectionListRenderer: {
                contents: [{ shelfRenderer: { content: { horizontalListRenderer: { items: [post('Ugkxliked', 'LIKE'), post('Ugkxnone', 'INDIFFERENT')] } } } }]
              }
            }
          }
        }
      }
    }
  }), [['Ugkxliked', 'LIKE'], ['Ugkxnone', null]])
})

test('builds the TV continuations of a video\'s comments', () => {
  const videoId = 'abcdefghijk'
  const options = newest => [0x22, 0x14, 0x22, 11, ...bytes(videoId), 0x30, newest, 0x78, 0x02, 0xf0, 0x03, 0x01]
  const panel = bytes('engagement-panel-comments-section')
  for (const newest of [0, 1]) {
    assert.deepEqual(decodeParams(createVideoCommentsContinuation(videoId, newest === 1)), [
      0x12, 13, 0x12, 11, ...bytes(videoId), 0x18, 0x06, 0x32, 0x3b, ...options(newest), 0x30, 0x01, 0x42, panel.length, ...panel
    ])
  }
})

test('encodes comment parameters in the layouts YouTube accepts', () => {
  const videoId = 'abcdefghijk'
  const video = { videoId }
  assert.deepEqual(decodeParams(createCommentParams(video)), [0x12, 11, ...bytes(videoId), 0x2a, 0x00, 0x50, 0x07])
  assert.deepEqual(decodeParams(createReplyParams(video, 'Ugparent')), [
    0x12, 11, ...bytes(videoId), 0x22, 8, ...bytes('Ugparent'), 0x2a, 0x02, 0x08, 0x00, 0x50, 0x07
  ])
  // A reply to a reply names its thread and the reply, so it nests under the reply.
  assert.deepEqual(decodeParams(createReplyParams(video, 'Ugparent.Ugreply')), [
    0x12, 11, ...bytes(videoId), 0x22, 8, ...bytes('Ugparent'), 0x2a, 0x02, 0x08, 0x00, 0x50, 0x07,
    0x72, 16, ...bytes('Ugparent.Ugreply')
  ])

  const action = (type, undo = []) => [0x08, type, 0x10, 0x02, 0x1a, 16, ...bytes('Ugparent.Ugreply'), 0x2a, 11, ...bytes(videoId), ...undo]
  assert.deepEqual(decodeParams(commentActionParams('like', 'Ugparent.Ugreply', video)), action(5))
  assert.deepEqual(decodeParams(commentActionParams('unlike', 'Ugparent.Ugreply', video)), action(5, [0x38, 0x01]))
  assert.deepEqual(decodeParams(commentActionParams('dislike', 'Ugparent.Ugreply', video)), action(4))
  assert.deepEqual(decodeParams(commentActionParams('undislike', 'Ugparent.Ugreply', video)), action(4, [0x38, 0x01]))
  assert.deepEqual(decodeParams(commentActionParams('delete', 'Ugparent.Ugreply', video)), action(6))

  // Replies take the same layout with their full ID.
  assert.deepEqual(decodeParams(updateCommentParams(video, 'Ugparent.Ugreply')), [
    0x0a, 16, ...bytes('Ugparent.Ugreply'), 0x22, 11, ...bytes(videoId), 0x2a, 0x02, 0x08, 0x00, 0x40, 0x0c, 0x92, 0x01, 0x00
  ])
})

test('encodes the parameters of comments on posts in the website\'s layouts', () => {
  const postId = 'Ugkxpost'
  const channelId = 'UCchannel'
  const post = { postId, channelId }
  // The post and its channel, as fields 20 and 21 (0xa2 0x01, 0xaa 0x01)
  const postFields = [0xa2, 0x01, 8, ...bytes(postId), 0xaa, 0x01, 9, ...bytes(channelId)]
  assert.deepEqual(decodeParams(createCommentParams(post)), [0x2a, 0x02, 0x08, 0x00, 0x50, 0x01, ...postFields])
  assert.deepEqual(decodeParams(createReplyParams(post, 'Ugparent')), [
    0x22, 8, ...bytes('Ugparent'), 0x2a, 0x02, 0x08, 0x00, 0x50, 0x01, ...postFields
  ])
  // Like the website, a reply to a reply names the reply before the post.
  assert.deepEqual(decodeParams(createReplyParams(post, 'Ugparent.Ugreply')), [
    0x22, 8, ...bytes('Ugparent'), 0x2a, 0x02, 0x08, 0x00, 0x50, 0x01, 0x72, 16, ...bytes('Ugparent.Ugreply'), ...postFields
  ])
  // Fields 10 and 11
  assert.deepEqual(decodeParams(updateCommentParams(post, 'Ugparent.Ugreply')), [
    0x0a, 16, ...bytes('Ugparent.Ugreply'), 0x2a, 0x02, 0x08, 0x00, 0x40, 0x01,
    0x52, 8, ...bytes(postId), 0x5a, 9, ...bytes(channelId), 0x92, 0x01, 0x00
  ])
  // Fields 22 and 23
  const action = (type, undo = []) => [
    0x08, type, 0x10, 0x07, 0x1a, 8, ...bytes('Ugparent'), 0xb2, 0x01, 8, ...bytes(postId), 0xba, 0x01, 9, ...bytes(channelId), ...undo
  ]
  assert.deepEqual(decodeParams(commentActionParams('like', 'Ugparent', post)), action(5))
  assert.deepEqual(decodeParams(commentActionParams('undislike', 'Ugparent', post)), action(4, [0x38, 0x01]))
  assert.deepEqual(decodeParams(commentActionParams('delete', 'Ugparent', post)), action(6))
})

test('encodes poll votes, quiz answers and post ratings like the website', () => {
  const post = [0x1a, 8, ...bytes('Ugkxpost')]
  const channel = [0x5a, 9, ...bytes('UCchannel')]
  const vote = (type, index, quiz = []) => [0x08, type, ...post, ...channel, 0x60, index, ...quiz]
  // The first choice is index 0, which is still sent.
  assert.deepEqual(decodeParams(pollVoteParams('Ugkxpost', 'UCchannel', 0, true)), vote(9, 0))
  assert.deepEqual(decodeParams(pollVoteParams('Ugkxpost', 'UCchannel', 2, false)), vote(10, 2))
  // Quiz answers add fields 40 and 41: a quiz, and whether the answer is correct.
  assert.deepEqual(decodeParams(pollVoteParams('Ugkxpost', 'UCchannel', 1, true, true)), vote(9, 1, [0xc0, 0x02, 1, 0xc8, 0x02, 1]))
  assert.deepEqual(decodeParams(pollVoteParams('Ugkxpost', 'UCchannel', 0, true, false)), vote(9, 0, [0xc0, 0x02, 1, 0xc8, 0x02, 0]))

  // Field 7 takes the rating back, and field 56 is 2 (0xc0 0x03).
  const rating = (type, undo) => [0x08, type, ...post, 0x38, undo, ...channel, 0xc0, 0x03, 2]
  assert.deepEqual(decodeParams(postRatingParams('like', 'Ugkxpost', 'UCchannel')), rating(5, 0))
  assert.deepEqual(decodeParams(postRatingParams('unlike', 'Ugkxpost', 'UCchannel')), rating(5, 1))
  assert.deepEqual(decodeParams(postRatingParams('dislike', 'Ugkxpost', 'UCchannel')), rating(4, 0))
  assert.deepEqual(decodeParams(postRatingParams('undislike', 'Ugkxpost', 'UCchannel')), rating(4, 1))

  // The post's page is field 56 with the channel, the post, and the channel again.
  assert.deepEqual([...Buffer.from(createPostPageParams('Ugkxpost', 'UCchannel'), 'base64')], [
    0xc2, 0x03, 32, 0x12, 9, ...bytes('UCchannel'), 0x1a, 8, ...bytes('Ugkxpost'), 0x5a, 9, ...bytes('UCchannel')
  ])
  // Channel IDs can contain underscores and hyphens.
  assert.equal(getPostPageChannelId(createPostPageParams('Ugkx-post_id', 'UCaaaaaaaaaaaaaaaaa-_bbb')), 'UCaaaaaaaaaaaaaaaaa-_bbb')
})

test('reads the share of each poll choice with and without the viewer\'s vote', () => {
  const choice = (count, ratio) => ({
    pollChoiceViewModel: {
      text: 'Choice',
      unselectedStateData: { voteCount: count, votePercentage: '', progressBarWidth: ratio },
      selectedStateData: { voteCount: count + 1, votePercentage: '', progressBarWidth: ratio + 0.01 }
    }
  })
  const page = choices => ({ contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { attachment: { pollViewModel: { choices } } } } }] } } })

  assert.deepEqual(parsePollResults(page([choice(30, 0.3), choice(70, 0.7)])), [
    { selected: { count: 31, ratio: 0.31 }, unselected: { count: 30, ratio: 0.3 } },
    { selected: { count: 71, ratio: 0.71 }, unselected: { count: 70, ratio: 0.7 } }
  ])
  // Pages without results, like quizzes or the message older app versions get, have none.
  assert.equal(parsePollResults(page([{ pollChoiceViewModel: { text: 'Choice' } }])), null)
  assert.equal(parsePollResults({ contents: { messageRenderer: {} } }), null)
})

test('loads post comments with a linked comment first, sorted as asked', () => {
  const decode = token => [...Buffer.from(token, 'base64')]
  const outer = Buffer.from(createPostCommentsContinuation('Ugkxpost', 'UCchannel', true, 'Ugthread.Ugreply'), 'base64')
  const location = Buffer.from('FEcomment_post_detail_page_web_top_level')
  // Field 3 follows the location: its tag, a one-byte length, and the inner
  // parameters, which are URL-encoded, URL-safe base64.
  const start = outer.indexOf(location) + location.length
  assert.equal(outer[start], 0x1a)
  const params = outer.subarray(start + 2, start + 2 + outer[start + 1]).toString()
  const inner = decode(decodeURIComponent(params).replaceAll('-', '+').replaceAll('_', '/'))
  const options = [0x30, 0x01, 0x78, 0x02, 0x82, 0x01, 16, ...bytes('Ugthread.Ugreply'), 0xea, 0x01, 8, ...bytes('Ugkxpost'), 0xf2, 0x01, 9, ...bytes('UCchannel')]
  assert.deepEqual(inner, [
    0x12, 5, ...bytes('posts'), 0xaa, 0x03, options.length + 20,
    0x22, options.length, ...options, 0x42, 16, ...bytes('comments-section')
  ])
})

test('reads posted comments and refusals from comment write responses', () => {
  const posted = parseCreatedComment({
    actionResult: { status: 'STATUS_SUCCEEDED' },
    actions: [
      { changeEngagementPanelVisibilityAction: {} },
      {
        listMutationCommand: {
          operations: {
            operations: [{
              insertItemSectionContent: {
                contents: [{
                  commentThreadRenderer: {
                    comment: {
                      commentRenderer: {
                        commentId: 'Ugnewcomment',
                        authorText: { simpleText: '@exampleviewer' },
                        authorThumbnail: { thumbnails: [{ url: 'https://yt3.example.com/avatar=s88', width: 88 }] },
                        contentText: { runs: [{ text: 'Example comment' }] }
                      }
                    }
                  }
                }]
              }
            }]
          }
        }
      }
    ]
  })
  assert.deepEqual(posted, {
    id: 'Ugnewcomment',
    author: '@exampleviewer',
    authorThumb: 'https://yt3.example.com/avatar=s88',
    text: 'Example comment'
  })

  assert.throws(() => parseCreatedComment({
    actionResult: { status: 'STATUS_FAILED', feedbackText: { runs: [{ text: 'Comments are limited' }] } }
  }), { message: 'Comments are limited' })

  assert.equal(isCommentActionSuccessful({ actionResults: [{ status: 'STATUS_SUCCEEDED' }] }, 'like', 'Ugcomment'), true)
  assert.equal(isCommentActionSuccessful({
    actions: [{ removeCommentAction: { commentId: 'Ugother', actionResult: { status: 'STATUS_SUCCEEDED' } } }]
  }, 'delete', 'Ugcomment'), false)
})

test('only uses the watch history URL of a playable TV player response', () => {
  const tracking = { videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback?docid=video000001' } }
  assert.equal(parseWatchHistoryUrl({ playabilityStatus: { status: 'OK' }, playbackTracking: tracking }), tracking.videostatsPlaybackUrl.baseUrl)
  assert.equal(parseWatchHistoryUrl({ playabilityStatus: { status: 'UNPLAYABLE' }, playbackTracking: tracking }), null)
})

test('reads the account watch history, its next page, and whether it is paused from the TV history page', () => {
  // The history tiles only link the channel from their menu.
  const historyTile = (videoId, channelId, icon) => {
    const item = tile({ videoId, title: `Video ${videoId}`, lines: [[{ text: { runs: [{ text: 'Example Channel' }] } }], [{ text: { simpleText: '12 views' } }]], duration: '1:05', icon })
    item.tileRenderer.onLongPressCommand = {
      showMenuCommand: {
        menu: {
          menuRenderer: {
            items: [
              { menuServiceItemRenderer: { text: { runs: [{ text: 'Remove from watch history' }] }, serviceEndpoint: { feedbackEndpoint: { feedbackToken: 'TOKEN' } } } },
              { menuNavigationItemRenderer: { text: { runs: [{ text: 'Go to channel' }] }, navigationEndpoint: { browseEndpoint: { browseId: channelId } } } }
            ]
          }
        }
      }
    }
    return item
  }
  const pauseButton = isToggled => ({
    toggleButtonRenderer: {
      isToggled,
      defaultServiceEndpoint: { pauseWatchHistoryEndpoint: {} },
      toggledServiceEndpoint: { resumeWatchHistoryEndpoint: {} }
    }
  })
  const surface = (content, isToggled) => ({
    tvBrowseRenderer: {
      content: {
        tvSurfaceContentRenderer: {
          header: { tvSurfaceHeaderRenderer: { buttons: [{ buttonRenderer: { text: { simpleText: 'All' } } }, pauseButton(isToggled)] } },
          content
        }
      }
    }
  })
  const next = token => [{ nextContinuationData: { continuation: token } }]

  const firstPage = parseWatchHistoryPage({
    contents: surface({ gridRenderer: { items: [historyTile('video000001', 'UCaaaaaaaaaaaaaaaaaaaaaa'), { tileRenderer: { contentType: 'TILE_CONTENT_TYPE_PLAYLIST' } }], continuations: next('PAGE2') } }, false)
  })
  assert.deepEqual(firstPage, {
    videos: [{ videoId: 'video000001', title: 'Video video000001', author: 'Example Channel', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa', lengthSeconds: 65, liveNow: false, isMusic: false }],
    continuation: 'PAGE2',
    paused: false
  })

  // Further pages come as grid continuations, and the last has no next page.
  // Songs keep YouTube's music marker, which Home's recommendations can leave out.
  const lastPage = parseWatchHistoryPage({ continuationContents: { gridContinuation: { items: [historyTile('video000002', 'UCbbbbbbbbbbbbbbbbbbbbbb', 'AUDIO')] } } })
  assert.deepEqual(lastPage.videos.map(({ videoId, isMusic }) => ({ videoId, isMusic })), [{ videoId: 'video000002', isMusic: true }])
  assert.equal(lastPage.continuation, null)
  assert.equal(lastPage.paused, null)

  // A paused, empty history has no grid, which is different from an unreadable page.
  assert.deepEqual(parseWatchHistoryPage({ contents: surface({}, true) }), { videos: [], continuation: null, paused: true })
  assert.throws(() => parseWatchHistoryPage({ contents: {} }))
})

test('only YouTube requests get the TV user agent, and the marker never leaves the app', () => {
  const youTubeHeaders = { 'OpenTubeX-YouTube-User-Agent': 'tizen', 'User-Agent': 'Electron' }
  assert.deepEqual(applyYouTubeUserAgent('https://www.youtube.com/youtubei/v1/player', youTubeHeaders), {
    'User-Agent': YOUTUBE_USER_AGENTS.tizen
  })

  for (const [url, client] of [['https://tracker.example/youtube.com/', 'tv'], ['https://www.youtube.com/tv', 'unknown']]) {
    assert.deepEqual(applyYouTubeUserAgent(url, { 'opentubex-youtube-user-agent': client, 'User-Agent': 'Electron' }), {
      'User-Agent': 'Electron'
    })
  }
})

test('search results come from the results shelf, with the channels of videos and playlists', async () => {
  const data = JSON.parse(await readFile(new URL('../../e2e/fixtures/innertube/youtube-account/search.json', import.meta.url), 'utf8'))
  const { parseLockupView } = createLocalFeedParsers(() => false)
  const { results, continuation } = parseSearchPage(data, parseLockupView)

  // The filter chips, the ad, the mix without a playlist page and the Shorts shelf after the results are left out.
  assert.deepEqual(results.map(result => result.type), ['video', 'channel', 'playlist'])
  const [video, channel, playlist] = results
  // Signed in, the channel shares one row with the views and date, and only the menu names it.
  assert.equal(video.videoId, 'sampleVid01')
  assert.equal(video.author, 'Sample Creator')
  assert.equal(video.authorId, 'UCsampleCreator00000000a')
  assert.equal(video.viewCount, 1200)
  assert.notEqual(video.published, undefined)
  assert.equal(video.lengthSeconds, 754)
  assert.equal(video.isMusic, true)
  assert.equal(channel.id, 'UCsampleChannel0000000ab')
  assert.equal(channel.name, 'Sample Channel')
  assert.equal(channel.handle, '@samplechannel')
  assert.equal(channel.subscribers, 15800000)
  assert.equal(channel.thumbnail, 'https://yt3.ggpht.com/sample-avatar=s176')
  assert.equal(playlist.playlistId, 'PLsamplePlaylist')
  assert.equal(playlist.channelName, 'Sample Curator')
  assert.equal(playlist.channelId, 'UCsampleCurator00000000b')
  assert.equal(playlist.videoCount, 12)
  assert.equal(continuation, 'sample-continuation')

  // Continuations put the next results in the same kind of shelf.
  const next = parseSearchPage({ continuationContents: { sectionListContinuation: data.contents.sectionListRenderer } }, parseLockupView)
  assert.deepEqual(next.results.map(result => result.type), ['video', 'channel', 'playlist'])
  assert.equal(next.continuation, 'sample-continuation')
  assert.deepEqual(parseSearchPage({}, parseLockupView), { results: [], continuation: null })
})

test('search results read the views apart from a channel named like a count', async () => {
  const data = JSON.parse(await readFile(new URL('../../e2e/fixtures/innertube/youtube-account/search.json', import.meta.url), 'utf8'))
  const lockup = data.contents.sectionListRenderer.contents[1].shelfRenderer.content.horizontalListRenderer.items[1].lockupViewModel
  lockup.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows[0].metadataParts[0].text.content = '71K'
  lockup.rendererContext.commandContext.onLongPress.innertubeCommand.showMenuCommand.subtitle.simpleText = '71K'
  const { parseLockupView } = createLocalFeedParsers(() => false)
  const [video] = parseSearchPage(data, parseLockupView).results

  assert.equal(video.author, '71K')
  assert.equal(video.viewCount, 1200)
})
