import { test, expect, sel } from '../../helpers/app.mjs'
import { activeTab, findWatchComponent, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { POST_LIVE_AUDIO_URL, POST_LIVE_VIDEO_URL, routePostLiveMedia } from '../../helpers/media.mjs'

/**
 * Opens a watch page whose yt-dlp source is an HLS manifest with the given audio renditions.
 * @param {string} audioTags the `#EXT-X-MEDIA` lines
 */
async function openHlsWatchPage(app, page, audioTags) {
  const master = `#EXTM3U
${audioTags}
#EXT-X-STREAM-INF:BANDWIDTH=84000,CODECS="avc1.42c00d,mp4a.40.2",RESOLUTION=320x180,AUDIO="audio"
video.m3u8
`
  await mockPlayableWatchPage(app, page)
  await routePostLiveMedia(page)

  await page.route('https://audio-default.test/*.m3u8', route => {
    const filename = new URL(route.request().url()).pathname
    const media = filename === '/video.m3u8' ? POST_LIVE_VIDEO_URL : POST_LIVE_AUDIO_URL
    return route.fulfill({
      contentType: 'application/x-mpegurl',
      body: filename === '/master.m3u8'
        ? master
        : `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXT-X-VERSION:7
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="${media}"
#EXTINF:2,
${media}
#EXT-X-ENDLIST
`
    })
  })
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('yt-dlp-get-playback-info')
    ipcMain.handle('yt-dlp-get-playback-info', () => ({
      isLive: false,
      liveStatus: 'not_live',
      hlsManifestUrl: 'https://audio-default.test/master.m3u8',
      formats: [],
      duration: 2,
      storyboardVtt: null,
      title: 'Original audio test',
      captions: [],
      captionTranslations: [],
      version: 'test'
    }))
  })

  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  await page.locator(sel.searchInput).press('Enter')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  // A cold watch page parses the player script before it applies the
  // yt-dlp source and mounts the player, which takes longer than the
  // default timeout on a busy machine.
  await expect(player.locator('video')).toBeAttached({ timeout: 30_000 })
  await expect.poll(() => player.locator('video').evaluate(video => video.readyState)).toBeGreaterThanOrEqual(2)
  return player
}

/** @returns {Promise<string | undefined>} */
function getActiveAudioLanguage(player) {
  return player.evaluate(element => (
    element.ui?.getControls().getPlayer()?.getVariantTracks().find(track => track.active)?.language
  ))
}

for (const [format, quality] of [['dash', '180'], ['audio', 'auto']]) {
  test.describe(`${format} with ${quality} quality`, () => {
    test.use({
      seed: {
        settings: {
          videoPlaybackEngine: 'yt-dlp',
          ytDlpPlaybackEngineDefaultMigration: true,
          defaultQuality: quality,
          defaultVideoFormat: format,
        }
      }
    })

    test('yt-dlp HLS starts with the original audio when YouTube marks every track non-default', async ({ app, page }) => {
      // Arabic comes first, and even the original has DEFAULT=NO.
      const player = await openHlsWatchPage(app, page, `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="ar",NAME="العربية - dubbed-auto",YT-EXT-AUDIO-CONTENT-ID="ar.10",DEFAULT=NO,AUTOSELECT=YES,URI="ar.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en-US",NAME="American English - original",YT-EXT-AUDIO-CONTENT-ID="en-US.4",DEFAULT=NO,AUTOSELECT=YES,URI="en.m3u8"`)
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('en-US')
      await openPlayerOptions(player)
      await player.locator('.shaka-overflow-menu').getByRole('menuitem', { name: 'Audio Tracks' }).click()
      await player.locator('.audio-tracks').getByRole('menuitemradio', { name: 'العربية - dubbed-auto' }).press('Space')
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('ar')
      // Rebuilding the list must not drop the focus before the menu hands it back
      await expect(player.locator('.audio-track-button')).toBeFocused()

      if (format === 'audio') {
        const watch = await page.evaluateHandle(findWatchComponent)
        for (const nextFormat of ['dash', 'audio', 'dash']) {
          await watch.evaluate((component, nextFormat) => component.proxy.handleFormatChange(nextFormat), nextFormat)
          await expect.poll(() => watch.evaluate(component => component.proxy.$refs.player.hasLoaded)).toBe(true)
          if (nextFormat === 'audio') {
            await expect(player.locator('video')).toHaveAttribute('poster', /i\.ytimg\.com/)
            await expect(player.locator('.musicAudioSurface')).toBeVisible()
          } else {
            await expect(player.locator('video')).not.toHaveAttribute('poster')
            await expect(player.locator('.musicAudioSurface')).toHaveCount(0)
          }
        }
        await watch.dispose()
      }
    })
  })
}

// Covers fixed quality, automatic quality and audio-only playback, which each pick the default audio differently
for (const [format, quality] of [['dash', '180'], ['dash', 'auto'], ['audio', 'auto']]) {
  test.describe(`${format} with ${quality} quality and automatic dubs`, () => {
    test.use({
      seed: {
        settings: {
          videoPlaybackEngine: 'yt-dlp',
          ytDlpPlaybackEngineDefaultMigration: true,
          defaultQuality: quality,
          defaultVideoFormat: format,
          autoSelectDubs: true,
        }
      }
    })

    test('plays the dub in the app language when the original audio is in another language', async ({ app, page }) => {
      // The Arabic dub comes first, but the user only reads the app language, English.
      const player = await openHlsWatchPage(app, page, `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="ar",NAME="العربية - dubbed-auto",YT-EXT-AUDIO-CONTENT-ID="ar.10",DEFAULT=NO,AUTOSELECT=YES,URI="ar.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="it",NAME="Italiano - original",YT-EXT-AUDIO-CONTENT-ID="it.4",DEFAULT=NO,AUTOSELECT=YES,URI="it.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en-US",NAME="American English - dubbed-auto",YT-EXT-AUDIO-CONTENT-ID="en-US.10",DEFAULT=NO,AUTOSELECT=YES,URI="en.m3u8"`)
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('en-US')
    })
  })
}

const ARABIC_DUB = 'العربية - dubbed-auto'
const TRACKS_WITH_DUB = `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="ar",NAME="${ARABIC_DUB}",YT-EXT-AUDIO-CONTENT-ID="ar.10",DEFAULT=NO,AUTOSELECT=YES,URI="ar.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en-US",NAME="American English - original",YT-EXT-AUDIO-CONTENT-ID="en-US.4",DEFAULT=NO,AUTOSELECT=YES,URI="en.m3u8"`

async function pickAudioTrack(player, name) {
  await openPlayerOptions(player)
  await player.locator('.shaka-overflow-menu').getByRole('menuitem', { name: 'Audio Tracks' }).click()
  await player.locator('.audio-tracks').getByRole('menuitemradio', { name }).click()
}

for (const [format, quality] of [['dash', '180'], ['dash', 'auto'], ['audio', 'auto']]) {
  test.describe(`${format} with ${quality} quality and a channel audio track`, () => {
    test.use({
      seed: {
        settings: {
          videoPlaybackEngine: 'yt-dlp',
          ytDlpPlaybackEngineDefaultMigration: true,
          defaultQuality: quality,
          defaultVideoFormat: format,
        }
      }
    })

    test('keeps a picked track after the player is replaced, and starts the channel\'s videos with the saved one', async ({ app, page }) => {
      const requestedPlaylists = []
      page.on('request', request => {
        const { hostname, pathname } = new URL(request.url())
        if (hostname === 'audio-default.test') requestedPlaylists.push(pathname)
      })
      const player = await openHlsWatchPage(app, page, TRACKS_WITH_DUB)
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('en-US')
      await pickAudioTrack(player, ARABIC_DUB)
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('ar')

      const view = await watchViewHandle(page)
      const replacePlayer = async () => {
        await player.evaluate(element => { element.dataset.replaced = 'false' })
        requestedPlaylists.length = 0
        await view.evaluate(view => {
          view.playbackRecovery.streamErrorReload.reset()
          return view.reloadYtDlpPlayerAfterStreamErrorOnce('test')
        })
        await expect(page.locator(`${activeTab} .ftVideoPlayer[data-replaced]`)).toHaveCount(0)
        await expect.poll(() => view.evaluate(view => view.$refs.player?.hasLoaded)).toBe(true)
      }
      await replacePlayer()
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('ar')

      const savedTracks = () => page.evaluate(() => Object.values(JSON.parse(window.$store.getters.getChannelAudioTracks)))
      // Saves only on request until auto-save is on
      expect(await savedTracks()).toEqual([])
      const saveMenu = page.locator(`${activeTab} .watchVideoInfo`).getByRole('button', { name: 'Save channel setting…', exact: true })
      await saveMenu.click()
      await page.locator('.channelSettingRow').getByRole('button', { name: 'Save Channel Audio Track', exact: true }).click()
      await expect.poll(savedTracks).toEqual(['ar'])

      // Another video of the channel plays the saved language from the start, without loading the original audio first
      await view.evaluate(view => { view.pickedAudioTracks.clear() })
      await replacePlayer()
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('ar')
      expect(requestedPlaylists).toContain('/ar.m3u8')
      expect(requestedPlaylists).not.toContain('/en.m3u8')

      await page.evaluate(() => window.$store.dispatch('updateAutoUpdateChannelAudioTracks', true))
      await pickAudioTrack(player, 'American English - original')
      await expect.poll(() => getActiveAudioLanguage(player)).toBe('en-US')
      await expect.poll(savedTracks).toEqual(['original'])
      await view.dispose()
    })
  })
}
