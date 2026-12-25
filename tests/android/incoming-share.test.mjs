import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { androidAppId, blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'

const enabled = Boolean(process.env.ANDROID_CDP_URL && process.env.ANDROID_SERIAL)
const id = 'abcdefghijk'
const url = `https://youtu.be/${id}?t=42&list=PL-share-test`
const adb = (...args) => execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, ...args], { encoding: 'utf8' })

// Shares text with the app like Android's share sheet.
const share = (text = `A shared video\n${url}`) => adb('shell', 'am', 'start',
  '-n', `${androidAppId()}/org.opentubex.app.MainActivity`, '-a', 'android.intent.action.SEND', '-t', 'text/plain',
  '--es', 'android.intent.extra.TEXT', `'${text}'`)

const sharePrompt = page => page.getByRole('dialog', { name: 'Shared YouTube link' })
const queueLength = page => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getWatchQueueLength)

test('a link shared while the app is closed opens with its time and playlist', { skip: !enabled }, async () => {
  adb('shell', 'am', 'force-stop', androidAppId())
  share()
  const { browser, page } = await connectAndroidApp()
  try {
    const prompt = sharePrompt(page)
    await expect(prompt).toContainText(url, { timeout: 60_000 })
    await blockAppNetwork(page)
    await prompt.getByRole('button', { name: 'Open in player' }).click()
    await expect(prompt).toHaveCount(0)
    const route = () => page.evaluate(() => {
      const { path, query } = document.querySelector('#app').__vue_app__.config.globalProperties.$router.currentRoute.value
      return { path, timestamp: String(query.timestamp), playlistId: query.playlistId }
    })
    await expect.poll(route).toEqual({ path: `/watch/${id}`, timestamp: '42', playlistId: 'PL-share-test' })
  } finally {
    await browser.close()
  }
})

test('links shared with the running app are queued, saved, or downloaded, and other text is refused', { skip: !enabled }, async () => {
  const { browser, page } = await connectAndroidApp()
  const prompt = sharePrompt(page)
  const action = name => prompt.getByRole('button', { name, exact: true })
  try {
    await blockAppNetwork(page)
    await page.evaluate(id => {
      document.querySelector('#app').__vue_app__.config.globalProperties.$store.state.settings.enableDownloads = true
      window.__androidTestNetwork.respond = url => url.includes('/youtubei/v1/player')
        ? { videoDetails: { videoId: id, title: 'Shared video', author: 'Test channel', channelId: 'UC-share-test', lengthSeconds: '120' } }
        : undefined
    }, id)
    const queued = await queueLength(page)

    share()
    await action('Add to Queue').click()
    await expect(prompt).toHaveCount(0)
    assert.equal(await queueLength(page), queued + 1)

    share()
    await action('Add to Playlist').click()
    const playlists = page.getByRole('dialog', { name: 'Save to' })
    await expect(playlists.getByRole('button', { name: 'Create New Playlist' })).toBeVisible()
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    await expect(playlists).toHaveCount(0)

    share()
    await action('Download').click()
    const download = page.locator('.downloadPromptCard')
    await expect(download.locator('.downloadVideoTitle')).toHaveText(url)
    await download.getByRole('button', { name: 'Cancel', exact: true }).click()

    // A failed lookup keeps the prompt open, and closing it cancels a running one.
    await page.evaluate(() => { window.__androidTestNetwork.respond = () => undefined })
    share()
    await action('Add to Queue').click()
    await expect(prompt.getByRole('alert')).toBeVisible({ timeout: 30_000 })
    await expect(action('Add to Queue')).toBeEnabled()
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    await expect(prompt).toHaveCount(0)
    assert.equal(await queueLength(page), queued + 1)

    // Text without a supported link also closes the prompt of an earlier share.
    share()
    await expect(prompt).toBeVisible()
    share('https://youtu.be/invalid')
    await expect(page.getByText('The shared text does not contain a supported YouTube link.', { exact: true })).toBeVisible()
    await expect(prompt).toHaveCount(0)
  } finally {
    await page.evaluate(() => window.__androidTestNetwork?.restore()).catch(() => {})
    await browser.close()
  }
})
