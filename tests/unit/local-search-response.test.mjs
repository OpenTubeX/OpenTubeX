import assert from 'node:assert/strict'
import test from 'node:test'
import { YT } from 'youtubei.js'

import { loadLocalApi } from '../helpers/local-api.mjs'

const { handleSearchResponse: normalize } = await loadLocalApi({ parseListItem: item => item })
const { handleSearchResponse } = await loadLocalApi()

function searchResponse(items) {
  return new YT.Search({}, {
    data: {
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [
                { itemSectionRenderer: { contents: items } }
              ]
            }
          }
        }
      }
    }
  })
}

test('preserves YouTube age-confirmation search notices through the real parser', () => {
  const response = searchResponse([{
    backgroundPromoRenderer: {
      title: { runs: [{ text: 'Confirm your age' }] },
      bodyText: { runs: [{ text: 'These results may be inappropriate for some users.' }] },
      icon: { iconType: 'EMPTY_SEARCH' },
      ctaButton: {
        buttonRenderer: {
          text: { runs: [{ text: 'Sign in' }] },
          navigationEndpoint: { signInEndpoint: { hack: true } }
        }
      }
    }
  }])
  const result = normalize(response)
  assert.equal(result.results.length, 0)
  assert.equal(result.continuationData, null)
  assert.equal(result.searchNotice?.title, 'Confirm your age')
  assert.equal(result.searchNotice?.body, 'These results may be inappropriate for some users.')
  assert.equal(result.searchNotice?.requiresAuthentication, true)
})

test('identifies a localized sign-in notice without matching English text', () => {
  const result = normalize(searchResponse([{
    backgroundPromoRenderer: {
      title: { simpleText: 'Bestätige dein Alter' },
      bodyText: { simpleText: 'Diese Ergebnisse sind möglicherweise unangemessen.' },
      ctaButton: { buttonRenderer: { navigationEndpoint: { signInEndpoint: {} } } }
    }
  }]))
  assert.equal(result.searchNotice.title, 'Bestätige dein Alter')
  assert.equal(result.searchNotice.requiresAuthentication, true)
})

test('keeps genuine empty searches separate from authentication notices', () => {
  const result = normalize(searchResponse([]))
  assert.equal(result.results.length, 0)
  assert.equal(result.searchNotice, null)
})

test('does not offer authentication for unrelated YouTube search notices', () => {
  const result = normalize(searchResponse([{
    backgroundPromoRenderer: {
      title: { simpleText: 'No results found' }, bodyText: { simpleText: 'Try a different search.' }
    }
  }]))
  assert.equal(result.searchNotice.requiresAuthentication, false)
})

test('parses a search continuation that has no header, as YouTube sends to mobile browsers', () => {
  const response = new YT.Search({}, {
    data: {
      onResponseReceivedCommands: [{
        appendContinuationItemsAction: {
          continuationItems: [{
            itemSectionRenderer: {
              contents: [{ videoRenderer: { videoId: 'AAAAAAAAAAA', title: { runs: [{ text: 'Placeholder video' }] } } }]
            }
          }]
        }
      }]
    }
  })
  const result = normalize(response)
  assert.equal(result.results.length, 1)
  assert.equal(result.results[0].video_id, 'AAAAAAAAAAA')
})

test('marks the Shorts that a search lists as regular videos', () => {
  const video = (videoId, navigationEndpoint) => ({
    videoRenderer: {
      videoId,
      title: { runs: [{ text: 'Placeholder video' }] },
      ownerText: { runs: [{ text: 'Creator', navigationEndpoint: { browseEndpoint: { browseId: 'UCAAAAAAAAAAAAAAAAAAAAAA' } } }] },
      viewCountText: { simpleText: '10 views' },
      navigationEndpoint
    }
  })
  const { results } = handleSearchResponse(searchResponse([
    video('DDDDDDDDDDD', { reelWatchEndpoint: { videoId: 'DDDDDDDDDDD' } }),
    video('EEEEEEEEEEE', { watchEndpoint: { videoId: 'EEEEEEEEEEE' } })
  ]))
  assert.deepEqual(results.map(({ videoId, isShort }) => [videoId, isShort]), [
    ['DDDDDDDDDDD', true],
    ['EEEEEEEEEEE', false]
  ])
})

test('lists the Shorts of a search result shelf', () => {
  const short = id => ({
    shortsLockupViewModel: {
      entityId: `shorts-shelf-item-${id}`,
      accessibilityText: 'Placeholder Short, 1.2 thousand views - play Short',
      onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: id } } },
      overlayMetadata: { primaryText: { content: 'Placeholder Short' }, secondaryText: { content: '1.2K views' } }
    }
  })
  const { results } = handleSearchResponse(searchResponse([
    { gridShelfViewModel: { contents: [short('BBBBBBBBBBB'), short('CCCCCCCCCCC')] } }
  ]))
  assert.deepEqual(results.map(({ videoId, isShort }) => [videoId, isShort]), [
    ['BBBBBBBBBBB', true],
    ['CCCCCCCCCCC', true]
  ])
})
