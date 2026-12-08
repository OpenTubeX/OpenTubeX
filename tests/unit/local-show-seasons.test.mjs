import assert from 'node:assert/strict'
import test from 'node:test'
import { Parser } from 'youtubei.js'
import { parseLocalShowSeasons } from '../../src/renderer/helpers/api/local-feed-parsers.js'

function subMenuItem(title, url, params) {
  return {
    title,
    navigationEndpoint: {
      commandMetadata: { webCommandMetadata: { url, webPageType: 'WEB_PAGE_TYPE_PLAYLIST', apiUrl: '/youtubei/v1/browse' } },
      browseEndpoint: { browseId: 'VLPLaaaaaaaaaa', params },
    },
  }
}

// Shaped like the browse response of a playlist's /show/ page
function showPageResponse(...items) {
  return Parser.parseResponse({
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{
          tabRenderer: {
            content: {
              sectionListRenderer: {
                contents: [{
                  itemSectionRenderer: {
                    contents: [{
                      playlistShowMetadataRenderer: {
                        collection: { sortFilterSubMenuRenderer: { subMenuItems: items } },
                      },
                    }],
                  },
                }],
              },
            },
          },
        }],
      },
    },
  })
}

test('lists the seasons of a show with the parameters that load each one', () => {
  const response = showPageResponse(
    subMenuItem('Season 1', '/show/VLPLaaaaaaaaaa?season=1&sbp=CgEx', 'kgYWCgExGgBAAQ%3D%3D'),
    subMenuItem('Season 2', '/show/VLPLaaaaaaaaaa?season=2&sbp=CgEy', 'kgYWCgEyGgBAAQ%3D%3D')
  )

  assert.deepEqual(parseLocalShowSeasons(response.contents_memo), [
    { season: '1', title: 'Season 1', params: 'kgYWCgExGgBAAQ==' },
    { season: '2', title: 'Season 2', params: 'kgYWCgEyGgBAAQ==' },
  ])
})

test('lists no seasons for playlists that are not shows', () => {
  const response = showPageResponse(
    subMenuItem('All episodes', '/show/VLPLaaaaaaaaaa?sbp=CgtB', 'kgYRCgtBbGxFcGlzb2RlcxoAQAE%3D'),
    subMenuItem('Top episodes for you', '/show/VLPLaaaaaaaaaa?sbp=ChFU', 'kgYXChFUb3BFcGlzb2Rlc0ZvcllvdRoAQAE%3D')
  )

  assert.deepEqual(parseLocalShowSeasons(response.contents_memo), [])
})
