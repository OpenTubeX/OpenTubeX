import { copyFile, writeFile } from 'node:fs/promises'
import { test, expect, INTERNET_CHECK_URL, goTo, readDatastore, waitForAppReady } from '../../helpers/app.mjs'
import { DEMO_MEDIA_PATH } from '../../helpers/media.mjs'
import { seekAsViewer } from '../../helpers/player.mjs'

test('a local file plays with the subtitles beside it, resumes from the recent files and stays out of the history', async ({ app, page }, testInfo) => {
  const file = testInfo.outputPath('demo.webm')
  await copyFile(DEMO_MEDIA_PATH, file)
  await writeFile(testInfo.outputPath('demo.en.srt'), '1\n00:00:00,000 --> 00:01:00,000\nBeside the file\n')
  /** @type {string[]} */
  const requests = []
  page.context().on('request', request => {
    if (/^(?:https?|wss?):/.test(request.url()) && request.url() !== INTERNET_CHECK_URL) requests.push(request.url())
  })
  await app.electronApp.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, file)
  await goTo(page, 'history')
  requests.length = 0

  const prompt = page.getByRole('dialog', { name: 'Open file' })
  await page.keyboard.press('Control+o')
  await prompt.getByRole('button', { name: 'Choose files' }).click()
  await expect(prompt).toBeHidden()
  const video = page.locator('video').first()
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0)
  await video.evaluate(seekAsViewer, 12)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(12)
  await page.keyboard.press('c')
  await expect(page.locator('.shaka-text-container')).toContainText('Beside the file')
  // The address names neither the file nor its folder
  expect(page.url()).toMatch(/#\/external-media\?url=local(?::|%3A)[\da-f-]{36}$/)

  await page.reload()
  await waitForAppReady(page)
  // Where it goes on, rather than how far it plays while this waits
  const resumedAt = await page.waitForFunction(() => document.querySelector('video')?.currentTime || null)
  expect(await resumedAt.jsonValue()).toBeGreaterThan(11)

  // Playing it to its end starts it over the next time
  await video.evaluate(element => element.play())
  await video.evaluate(seekAsViewer, 29)
  await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
  await page.reload()
  await waitForAppReady(page)
  await page.locator('.topNav .navBackButton button').click()
  await expect(page).toHaveURL(/#\/history/)
  await page.keyboard.press('Control+o')
  await prompt.getByRole('button', { name: /^demo/ }).click()
  await expect(page).toHaveURL(/#\/external-media/)
  await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0 && element.currentTime < 12)).toBe(true)
  await expect(page).toHaveTitle('demo - OpenTubeX')

  await page.keyboard.press('Control+o')
  await prompt.getByRole('button', { name: 'Clear recent files' }).click()
  await expect(prompt.getByRole('button', { name: /^demo/ })).toHaveCount(0)
  expect(readDatastore(app.userDataDir, 'history')).toEqual([])
  expect(requests).toEqual([])
})
