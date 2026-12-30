import { chooseSelectOption, test, expect } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, mockSponsorSegments } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

test.use({ seed: { settings: WATCH_PAGE_SEED } })

test('mutes SponsorBlock mute segments without skipping', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  let submittedBody = null
  await mockSponsorSegments(page, [{ UUID: 'mute-segment', actionType: 'mute', category: 'sponsor', segment: [2, 10], videoDuration: 19 }])
  await page.route('**/api/skipSegments', async route => {
    submittedBody = route.request().postDataJSON()
    await route.fulfill({
      body: JSON.stringify([{
        UUID: 'submitted-mute-segment',
        category: 'sponsor',
        segment: [11, 12]
      }]),
      contentType: 'application/json'
    })
  })
  await page.evaluate(async () => {
    const store = window.$store
    store.commit('setUseSponsorBlock', true)
    await store.dispatch('updateSponsorBlockEnableSubmission', true)
  })

  await openMockedVideo(page)

  const video = page.locator('.ftVideoPlayer video')
  const muteNotification = page.locator('.skippedSegment').filter({ hasText: 'Sponsor Muted' })
  // A busy machine can play into the segment before the test gets here, where
  // unmuting the video below would count as the viewer's choice.
  await video.evaluate(element => {
    element.pause()
    element.currentTime = 1
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(muteNotification).toHaveCount(0)
  await expect(video).toHaveJSProperty('muted', false)

  await video.evaluate(element => {
    element.pause()
    element.muted = false
    element.currentTime = 3
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(video).toHaveJSProperty('muted', true)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeLessThan(10)

  await expect(muteNotification).toBeVisible()
  await expect(muteNotification.locator('.skippedSegmentTimer')).toHaveText('7s')
  await muteNotification.getByRole('button', { name: /Unmute/ }).click()
  await expect(video).toHaveJSProperty('muted', false)
  await expect(muteNotification).toBeVisible()
  await expect(muteNotification.getByRole('button', { name: /Mute/ })).toBeVisible()

  await video.evaluate(element => {
    element.currentTime = 4
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(muteNotification).toBeVisible()
  await muteNotification.getByRole('button', { name: /Mute/ }).click()
  await expect(video).toHaveJSProperty('muted', true)

  await video.evaluate(element => {
    element.currentTime = 11
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(video).toHaveJSProperty('muted', false)
  await expect(muteNotification).toHaveCount(0)

  await video.evaluate(element => {
    element.muted = true
    element.currentTime = 3
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(muteNotification).toBeVisible()
  await muteNotification.getByRole('button', { name: /Unmute/ }).click()
  await expect(video).toHaveJSProperty('muted', false)
  await video.evaluate(element => {
    element.currentTime = 11
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(video).toHaveJSProperty('muted', true)
  await video.evaluate(element => { element.muted = false })

  await video.evaluate(element => {
    element.pause()
    element.currentTime = 11
  })
  await page.locator('.sponsorblock-start-button').click({ force: true })
  await video.evaluate(element => { element.currentTime = 12 })
  await page.locator('.sponsorblock-end-button').click({ force: true })

  const submissionMenu = page.locator('.sponsorBlockSubmissionMenu')
  await chooseSelectOption(submissionMenu.locator('.select-text').nth(1), 'mute')
  await submissionMenu.getByRole('button', { name: 'Preview' }).click()
  await video.evaluate(element => {
    element.currentTime = 11.5
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(video).toHaveJSProperty('muted', true)
  await video.evaluate(element => {
    element.currentTime = 12.1
    element.dispatchEvent(new Event('timeupdate'))
  })
  await expect(video).toHaveJSProperty('muted', false)

  await submissionMenu.locator('.sponsorBlockSubmissionButton').click()
  await expect.poll(() => submittedBody).not.toBeNull()
  expect(submittedBody.segments).toEqual([{
    actionType: 'mute',
    category: 'sponsor',
    description: '',
    segment: [11, 12]
  }])
})
