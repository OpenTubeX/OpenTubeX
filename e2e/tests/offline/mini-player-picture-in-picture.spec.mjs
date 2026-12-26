import { test, expect, goTo } from '../../helpers/app.mjs'
import { downloadedPlaylistSeed } from '../../helpers/downloads.mjs'
import { setFocused, pictureInPictureActive } from '../../helpers/player.mjs'

test.use({
  seed: {
    settings: {
      landingPage: 'history',
      enableDownloads: true,
      keepPlayingOnNavigation: true,
      defaultInterval: 0,
      autoPictureInPictureTriggers: ['tab', 'minimize', 'blur'],
    },
    ...downloadedPlaylistSeed(),
  },
})

async function openPlaylistVideo(app, page) {
  await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
  await setFocused(app, page, true)
  await goTo(page, 'userplaylists')
  await page.getByText('Downloaded playlist').click()
  await page.locator('.ft-list-video').filter({ hasText: 'Playlist video one' }).locator('.thumbnailLink').click()
  const player = page.locator('.ftVideoPlayer')
  const video = player.locator('video')
  await expect(video).toHaveAttribute('src', /^downloadmedia:\/\/file\/1\/offline0001/)
  await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0)).toBe(true)
  return { player, video }
}

test('returns from Picture-in-Picture to the mini player', async ({ app, page }) => {
  const { player, video } = await openPlaylistVideo(app, page)
  await page.getByRole('link', { name: 'Go to History', exact: true }).click()
  await expect(player).toHaveClass(/scrollMiniPlayer/)

  await setFocused(app, page, false)
  await expect.poll(() => pictureInPictureActive(page)).toBe(true)
  await setFocused(app, page, true)
  await expect.poll(() => pictureInPictureActive(page)).toBe(false)
  await expect(player).toHaveClass(/scrollMiniPlayer/)
  await expect(player).toBeVisible()
  await expect.poll(() => video.evaluate(element => !element.paused)).toBe(true)
})

test('returns from Picture-in-Picture to the next playlist video', async ({ app, page }) => {
  const { player, video } = await openPlaylistVideo(app, page)
  await setFocused(app, page, false)
  await expect.poll(() => pictureInPictureActive(page)).toBe(true)
  await video.evaluate(element => { element.currentTime = element.duration - 0.2 })
  await expect(video).toHaveAttribute('src', /^downloadmedia:\/\/file\/2\/offline0002/)
  await expect.poll(() => pictureInPictureActive(page)).toBe(true)

  await setFocused(app, page, true)
  await expect.poll(() => pictureInPictureActive(page)).toBe(false)
  await expect(page).toHaveURL(/#\/watch\/offline0002\?/)
  await expect(player).not.toHaveClass(/scrollMiniPlayer/)
  await expect(player).toBeVisible()
})

test('plays the next playlist video in Picture-in-Picture opened from the mini player', async ({ app, page }) => {
  const { player, video } = await openPlaylistVideo(app, page)
  await page.getByRole('link', { name: 'Go to History', exact: true }).click()
  await expect(player).toHaveClass(/scrollMiniPlayer/)
  await setFocused(app, page, false)
  await expect.poll(() => pictureInPictureActive(page)).toBe(true)

  await video.evaluate(element => { element.currentTime = element.duration - 0.2 })
  await expect(video).toHaveAttribute('src', /^downloadmedia:\/\/file\/2\/offline0002/)
  await expect.poll(() => pictureInPictureActive(page)).toBe(true)
  await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0.1)).toBe(true)
  await expect(page).toHaveURL(/#\/history$/)

  await setFocused(app, page, true)
  await expect.poll(() => pictureInPictureActive(page)).toBe(false)
  await expect(player).toHaveClass(/scrollMiniPlayer/)
  await expect(player).toBeVisible()
})
