import { test, expect } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true
    }
  }
})

const volumeState = video => video.evaluate(element => ({
  volume: Math.round(element.volume * 100) / 100,
  muted: element.muted
}))

/** Replaces the device that the computer running the test plays audio on. */
async function setOutputDevice(app, name) {
  await app.electronApp.evaluate(({ BrowserWindow, ipcMain }, name) => {
    ipcMain.removeHandler('get-audio-output-device')
    ipcMain.handle('get-audio-output-device', () => name)
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('audio-output-device-changed', name)
  }, name)
}

test('remembers the volume of each output device', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await setOutputDevice(app, 'Headphones')
  await page.evaluate(() => {
    localStorage.setItem('playerVolume', '0.4')
    localStorage.setItem('playerMuted', 'false')
  })
  const video = await openMockedVideo(page)
  await expect.poll(() => volumeState(video)).toEqual({ volume: 0.4, muted: false })

  // A new device starts at the current volume. Turning it up doesn't affect the headphones,
  // even though their volume was never changed.
  await setOutputDevice(app, 'Speakers')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('playerVolumePerOutputDevice'))))
    .toEqual({ Headphones: 0.4, Speakers: 0.4 })
  await video.evaluate(element => { element.volume = 1 })
  await expect.poll(() => page.evaluate(() => localStorage.getItem('playerVolume'))).toBe('1')

  // The playing video follows the device, and stays muted
  await video.evaluate(element => { element.muted = true })
  await setOutputDevice(app, 'Headphones')
  await expect.poll(() => volumeState(video)).toEqual({ volume: 0.4, muted: true })
  await video.evaluate(element => { element.muted = false })
  await expect.poll(() => page.evaluate(() => localStorage.getItem('playerMuted'))).toBe('false')

  const nextVideo = await openMockedVideo(page, 'aqz-KE-bpKQ')
  await expect.poll(() => volumeState(nextVideo)).toEqual({ volume: 0.4, muted: false })
  await setOutputDevice(app, 'Speakers')
  await expect.poll(() => volumeState(nextVideo)).toEqual({ volume: 1, muted: false })
})

test('unmuting after turning the volume down to 0 restores the volume', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.evaluate(() => {
    localStorage.setItem('playerVolume', '0.5')
    localStorage.setItem('playerMuted', 'false')
  })
  const video = await openMockedVideo(page)
  await expect.poll(() => volumeState(video)).toEqual({ volume: 0.5, muted: false })

  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const turnDown = async () => {
    await player.focus()
    // At once, like holding the key
    await player.evaluate(element => {
      for (let i = 0; i < 10; i++) {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true, cancelable: true }))
      }
    })
    await expect.poll(() => volumeState(video)).toEqual({ volume: 0, muted: true })
  }

  await turnDown()
  await player.locator('.shaka-mute-button').first().dispatchEvent('click')
  await expect.poll(() => volumeState(video)).toEqual({ volume: 0.5, muted: false })

  await turnDown()
  await page.keyboard.press('m')
  await expect.poll(() => volumeState(video)).toEqual({ volume: 0.5, muted: false })

  // The next video starts muted, and unmutes at the same volume
  await turnDown()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('playerMuted'))).toBe('true')
  const nextVideo = await openMockedVideo(page, 'aqz-KE-bpKQ')
  await expect.poll(() => volumeState(nextVideo)).toEqual({ volume: 0.5, muted: true })
})
