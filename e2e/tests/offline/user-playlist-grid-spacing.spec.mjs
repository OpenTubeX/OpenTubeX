import { test, expect, goTo, updateInputWithoutScrolling } from '../../helpers/app.mjs'

test.use({
  seed: {
    settings: { listType: 'grid', baseTheme: 'openTubeXDark' },
    playlists: Array.from({ length: 12 }, (_, index) => ({
      _id: `grid-spacing-${index}`,
      playlistName: index === 7 ? 'Playlist 8 with a longer title that wraps on a phone' : `Playlist ${index + 1}`,
      protected: false,
      description: '',
      videos: [{
        videoId: 'aaaaaaaaaaa',
        playlistItemId: `grid-video-${index}`,
        title: 'Fixture video',
        author: 'Test Channel',
        lengthSeconds: 120,
        type: 'video'
      }],
      lastUpdatedAt: 1700000000000 + index
    }))
  }
})

test('playlist overview keeps valid scroll geometry when its content shrinks', async ({ app, page }) => {
  await app.electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(0.95)
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await goTo(page, 'userplaylists')
  const toggle = page.getByRole('button', { name: /^Search for playlists$/i })
  await toggle.click()
  const search = page.getByRole('searchbox', { name: /^Search for playlists$/i })
  const originalPlaylists = await page.evaluate(() => JSON.parse(JSON.stringify(
    window.$store.state.playlists.playlists
  )))
  for (const trigger of ['thumbnail size', 'resize', 'search', 'remove', 'replace', 'collapse search']) {
    await page.setViewportSize({ width: 393, height: 520 })
    await page.evaluate(async playlists => {
      const store = window.$store
      store.commit('setAllPlaylists', playlists)
      await store.dispatch('updateThumbnailSize', 110)
    }, originalPlaylists)
    await search.fill('')
    await expect.poll(() => page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
      return window.scrollY
    })).toBeGreaterThan(500)
    const previousHeight = await page.evaluate(() => document.documentElement.scrollHeight)
    if (trigger === 'resize') await page.setViewportSize({ width: 1440, height: 520 })
    else if (trigger === 'collapse search') await toggle.evaluate(button => button.click())
    else if (trigger === 'search') await updateInputWithoutScrolling(search, 'Playlist 1')
    else {
      await page.evaluate(async trigger => {
        const store = window.$store
        if (trigger === 'thumbnail size') await store.dispatch('updateThumbnailSize', 60)
        else if (trigger === 'remove') store.commit('removePlaylists', store.state.playlists.playlists.slice(1).map(playlist => playlist._id))
        else store.commit('setAllPlaylists', store.state.playlists.playlists.slice(0, 1))
      }, trigger)
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(previousHeight)
    await expect(async () => {
      const geometry = await page.evaluate(() => {
        const root = document.documentElement
        const scrollbar = document.querySelector('body > .os-scrollbar-vertical')
        const track = scrollbar.querySelector('.os-scrollbar-track').getBoundingClientRect()
        const handleElement = scrollbar.querySelector('.os-scrollbar-handle')
        const handle = handleElement.getBoundingClientRect()
        const range = Math.max(0, root.scrollHeight - innerHeight)
        return {
          offset: scrollY,
          range,
          thumbError: Math.abs(handle.height - Math.max(parseFloat(getComputedStyle(handleElement).minHeight), track.height * innerHeight / root.scrollHeight)),
          thumbOverflow: handle.bottom - track.bottom,
          unusable: scrollbar.classList.contains('os-scrollbar-unusable')
        }
      })
      expect(geometry.offset, trigger).toBeGreaterThanOrEqual(0)
      expect(geometry.offset, trigger).toBeLessThanOrEqual(geometry.range + 1)
      expect(geometry.thumbError, trigger).toBeLessThanOrEqual(2)
      expect(geometry.thumbOverflow, trigger).toBeLessThanOrEqual(2)
      expect(geometry.unusable, trigger).toBe(geometry.range <= 1)
    }).toPass()
  }
})
