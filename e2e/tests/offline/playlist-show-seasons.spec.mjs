import { test, expect, sel, abortUnmockedRequest, chooseSelectOption, goTo } from '../../helpers/app.mjs'
import { fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

const playlistId = 'PLshowseasons'
const showPageParams = 'kgYCQAE='
const seasonParams = { 1: 'kgYDCgEx', 2: 'kgYDCgEy' }
const episodes = {
  1: ['Season one episode one', 'Season one episode two'],
  2: ['Season two episode one'],
}
const allEpisodes = [...episodes[1], ...episodes[2]]

const channelName = 'Show channel'
const channelByline = { runs: [{ text: channelName, navigationEndpoint: { browseEndpoint: { browseId: 'UCshowchannel' } } }] }

/**
 * @param {string} title
 * @param {number} index
 * @param {boolean} showPage show pages list a season's episodes without their channel
 */
function episodeRenderer(title, index, showPage) {
  const videoId = `showep${String(index).padStart(5, '0')}`
  return {
    playlistVideoRenderer: {
      videoId,
      title: { simpleText: title, accessibility: { accessibilityData: { label: title } } },
      index: { simpleText: String(index + 1) },
      ...(showPage ? {} : { shortBylineText: channelByline }),
      thumbnail: { thumbnails: [] },
      isPlayable: true,
      lengthSeconds: '60',
      lengthText: { simpleText: '1:00' },
      navigationEndpoint: { watchEndpoint: { videoId, playlistId } },
    },
  }
}

function seasonMenuItem(season) {
  return {
    title: `Season ${season}`,
    navigationEndpoint: {
      commandMetadata: { webCommandMetadata: { url: `/show/VL${playlistId}?season=${season}&sbp=CgEx`, webPageType: 'WEB_PAGE_TYPE_PLAYLIST', apiUrl: '/youtubei/v1/browse' } },
      browseEndpoint: { browseId: `VL${playlistId}`, params: encodeURIComponent(seasonParams[season]) },
    },
  }
}

/**
 * The whole playlist, with its details, or with show parameters, one season
 * of it below the list of seasons, like YouTube's /show/ pages.
 * @param {string[]} titles
 * @param {boolean} showPage
 */
function browseResponse(titles, showPage) {
  const sections = [{
    itemSectionRenderer: {
      contents: [{ playlistVideoListRenderer: { playlistId, contents: titles.map(title => episodeRenderer(title, allEpisodes.indexOf(title), showPage)) } }],
    },
  }]
  if (showPage) {
    sections.unshift({
      itemSectionRenderer: {
        contents: [{ playlistShowMetadataRenderer: { collection: { sortFilterSubMenuRenderer: { subMenuItems: [seasonMenuItem(1), seasonMenuItem(2)] } } } }],
      },
    })
  }

  return {
    metadata: showPage ? undefined : { playlistMetadataRenderer: { title: 'Test show', description: '' } },
    sidebar: {
      playlistSidebarRenderer: {
        items: [{
          playlistSidebarPrimaryInfoRenderer: {
            title: { simpleText: 'Test show' },
            stats: [{ simpleText: showPage ? '2 seasons' : `${allEpisodes.length} videos` }, { simpleText: 'No views' }],
            thumbnailRenderer: { playlistVideoThumbnailRenderer: { thumbnail: { thumbnails: [] } } },
          },
        }, {
          playlistSidebarSecondaryInfoRenderer: {
            videoOwner: { videoOwnerRenderer: { title: channelByline, thumbnail: { thumbnails: [] } } },
          },
        }],
      },
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{ tabRenderer: { selected: true, content: { sectionListRenderer: { contents: sections } } } }],
      },
    },
  }
}

test.use({
  seed: {
    settings: {
      currentLocale: 'en-US',
      animationSpeed: 0,
      backendPreference: 'local',
      backendFallback: false,
      enableSearchSuggestions: false,
      playlistViewType: 'list',
    },
  },
})

test('lists the episodes of the season a show link names or that is chosen, also for saved shows', async ({ app, page }) => {
  /** @type {(string | undefined)[]} */
  const requestedParams = []
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await mockPlayableWatchPage(app, page)
  await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await page.route('https://www.youtube.com/youtubei/v1/browse**', route => {
    const { browseId, params } = route.request().postDataJSON() ?? {}
    if (browseId !== `VL${playlistId}`) return route.fallback()

    requestedParams.push(params)
    const season = Object.keys(seasonParams).find(key => seasonParams[key] === params)
    if (params === showPageParams) return route.fulfill({ json: browseResponse(episodes[1], true) })
    if (season) return route.fulfill({ json: browseResponse(episodes[season], true) })
    return route.fulfill({ json: browseResponse(allEpisodes, false) })
  })

  const titles = page.locator('.playlistItems .h3Title').filter({ visible: true })
  const seasonSelect = page.locator('.seasonSelect select')

  await page.locator(sel.searchInput).fill(`https://www.youtube.com/show/VL${playlistId}?season=2`)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator('.playlistInfo')).toContainText('Test show')
  await expect(seasonSelect).toHaveValue('2')
  await expect(titles).toHaveText(episodes[2])
  // The episodes name the show's channel, which the season lists without them
  await expect(page.locator('.playlistItems .channelName').filter({ visible: true })).toHaveText([channelName])
  // The playlist's details come from the playlist, the episodes from the season
  expect(requestedParams.toSorted()).toEqual([undefined, seasonParams[2], showPageParams].toSorted())

  await chooseSelectOption(seasonSelect, '')
  await expect(titles).toHaveText(allEpisodes)

  await chooseSelectOption(seasonSelect, '1')
  await expect(titles).toHaveText(episodes[1])
  // Restored tabs and going back list the season again
  await expect(page).toHaveURL(/[?&]season=1\b/)

  // Saved shows reopen with their seasons
  await page.locator('.playlistInfo').getByTitle('Save Playlist').click()
  await expect.poll(() => page.evaluate(id => window.$store.getters.getPlaylistBookmark(id)?.isShow, playlistId)).toBe(true)
  await goTo(page, 'userplaylists')
  await page.getByRole('link', { name: 'Test show' }).first().click()
  await expect(titles).toHaveText(allEpisodes)
  await expect(seasonSelect).toHaveValue('')

  // Episodes play in the whole show, as they do when opened in a new tab
  await chooseSelectOption(seasonSelect, '2')
  await expect(titles).toHaveText(episodes[2])
  await titles.first().click()
  await expect(page.locator('.watchVideoPlaylist .playlistItem')).toHaveCount(allEpisodes.length)
})

test('lists the season the route names when it changes while the playlist loads', async ({ page }) => {
  /** @type {() => void} */
  let releaseFirstSeason
  const firstSeasonReleased = new Promise(resolve => { releaseFirstSeason = resolve })
  let firstSeasonRequested = false
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await page.route('https://www.youtube.com/youtubei/v1/browse**', async route => {
    const { browseId, params } = route.request().postDataJSON() ?? {}
    const season = Object.keys(seasonParams).find(key => seasonParams[key] === params)
    if (params === showPageParams) return route.fulfill({ json: browseResponse(episodes[1], true) })
    if (season) {
      // The other show's first season arrives only after its link named another season
      if (browseId === 'VLPLothershow' && season === '1') {
        firstSeasonRequested = true
        await firstSeasonReleased
      }
      return route.fulfill({ json: browseResponse(episodes[season], true) })
    }
    return route.fulfill({ json: browseResponse(allEpisodes, false) })
  })

  const titles = page.locator('.playlistItems .h3Title').filter({ visible: true })
  const seasonSelect = page.locator('.seasonSelect select')
  /** @param {string} url */
  async function open(url) {
    await page.locator(sel.searchInput).fill(url)
    await page.locator(sel.searchInput).press('Enter')
  }

  // A show link to the playlist that is already open lists its seasons
  await open(`https://www.youtube.com/playlist?list=${playlistId}`)
  await expect(titles).toHaveText(allEpisodes)
  await expect(seasonSelect).toHaveCount(0)
  await page.locator('.playlistInfo').getByTitle('Save Playlist').click()
  const savedAsShow = () => page.evaluate(id => window.$store.getters.getPlaylistBookmark(id)?.isShow ?? false, playlistId)
  await expect.poll(savedAsShow).toBe(false)
  await open(`https://www.youtube.com/show/VL${playlistId}?season=2`)
  await expect(seasonSelect).toHaveValue('2')
  await expect(titles).toHaveText(episodes[2])
  // and the saved playlist reopens as a show
  await expect.poll(savedAsShow).toBe(true)

  await open('https://www.youtube.com/show/VLPLothershow?season=1')
  await expect.poll(() => firstSeasonRequested).toBe(true)
  await open('https://www.youtube.com/show/VLPLothershow?season=2')
  releaseFirstSeason()
  await expect(seasonSelect).toHaveValue('2')
  await expect(titles).toHaveText(episodes[2])
})
