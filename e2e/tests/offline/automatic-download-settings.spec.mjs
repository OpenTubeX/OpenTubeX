import { DBActions } from '../../../src/constants.js'
import { test, expect, goToSettingsSection } from '../../helpers/app.mjs'

const ALPHA_CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const BETA_CHANNEL_ID = 'UCbbbbbbbbbbbbbbbbbbbbbb'

async function delayNextRuleWrite(app) {
  await app.electronApp.evaluate(({ ipcMain }, upsert) => {
    const original = ipcMain._invokeHandlers.get('db-settings')
    let firstWrite = true
    globalThis.automaticRuleWriteCount = 0
    ipcMain.removeHandler('db-settings')
    ipcMain.handle('db-settings', async (event, request) => {
      if (request.action === upsert && request.data._id === 'ytDlpAutomaticDownloadRules') {
        globalThis.automaticRuleWriteCount++
        if (firstWrite) {
          firstWrite = false
          await new Promise(resolve => { globalThis.releaseAutomaticDownloadWrite = resolve })
        }
      }
      return original(event, request)
    })
  }, DBActions.GENERAL.UPSERT)
}

/** Opens the rules of the channels, `count` of which are saved. */
async function openRules(page, count = 0) {
  await goToSettingsSection(page, 'download')
  await page.getByRole('button', { name: `Manage automatic downloads (${count})` }).click()
  const rule = name => page.locator('.channelRule', { has: page.getByRole('checkbox', { name, exact: true }) })
  return { alpha: rule('Alpha Channel'), beta: rule('Beta Channel') }
}

const ruleWriteHeld = app =>
  expect.poll(() => app.electronApp.evaluate(() => typeof globalThis.releaseAutomaticDownloadWrite)).toBe('function')

const releaseRuleWrite = app => app.electronApp.evaluate(() => globalThis.releaseAutomaticDownloadWrite?.())

/** The rules in the settings database. */
const savedRules = page => page.evaluate(async () => {
  const settings = await window.ftElectron.dbSettings(1)
  return JSON.parse(settings.find(setting => setting._id === 'ytDlpAutomaticDownloadRules').value)
})

test.use({
  seed: {
    settings: { currentLocale: 'en-US', fetchSubscriptionsAutomatically: false },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      subscriptions: [
        { id: ALPHA_CHANNEL_ID, name: 'Alpha Channel', thumbnail: '' },
        { id: BETA_CHANNEL_ID, name: 'Beta Channel', thumbnail: '' }
      ]
    }]
  }
})

test('shows channel options before saving and preserves rapid edits', async ({ app, page }) => {
  const { alpha, beta } = await openRules(page)
  await delayNextRuleWrite(app)

  await alpha.getByText('Alpha Channel', { exact: true }).click()
  try {
    await ruleWriteHeld(app)
    await expect(alpha.getByRole('checkbox', { name: 'Alpha Channel', exact: true })).toBeChecked()
    await expect(alpha.locator('.channelRuleOptions')).toBeVisible({ timeout: 1000 })
    expect(await page.evaluate(() => JSON.parse(window.$store.getters.getYtDlpAutomaticDownloadRules))).toEqual({})
    await beta.getByText('Beta Channel', { exact: true }).click()
    await expect(beta.locator('.channelRuleOptions')).toBeVisible({ timeout: 1000 })
    expect(await page.evaluate(() => JSON.parse(window.$store.getters.getYtDlpAutomaticDownloadRules))).toEqual({})
    await alpha.getByText('Shorts', { exact: true }).click()
    await alpha.getByRole('textbox', { name: 'Title includes', exact: true }).fill('Keep this edit')
    await beta.getByText('Beta Channel', { exact: true }).click()
    await expect(beta.locator('.channelRuleOptions')).toHaveCount(0)
    await beta.getByText('Beta Channel', { exact: true }).click()
    await expect(beta.locator('.channelRuleOptions')).toBeVisible({ timeout: 1000 })
  } finally {
    await releaseRuleWrite(app)
    await expect(alpha.locator('.channelRuleOptions')).toBeVisible()
  }

  await expect.poll(() => savedRules(page)).toEqual({
    [ALPHA_CHANNEL_ID]: expect.objectContaining({ includeShorts: true, titleIncludes: 'Keep this edit' }),
    [BETA_CHANNEL_ID]: expect.objectContaining({ includeVideos: true })
  })
  await expect(alpha.getByRole('checkbox', { name: 'Shorts', exact: true })).toBeChecked()
  await expect(alpha.getByRole('textbox', { name: 'Title includes', exact: true })).toHaveValue('Keep this edit')
})

test('persists queued edits after the user activation window expires', async ({ app, page }) => {
  const { alpha, beta } = await openRules(page)
  await delayNextRuleWrite(app)
  await alpha.getByText('Alpha Channel', { exact: true }).click()
  await ruleWriteHeld(app)
  await beta.getByText('Beta Channel', { exact: true }).click()
  const active = await app.electronApp.evaluate(async ({ BrowserWindow }) => {
    // Renderer evaluation can itself activate the page; wait and sample from main.
    const webContents = BrowserWindow.getAllWindows()[0].webContents
    const deadline = Date.now() + 15_000
    let active = true
    while (active && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 100))
      active = await webContents.executeJavaScript('navigator.userActivation.isActive', false)
    }
    globalThis.releaseAutomaticDownloadWrite()
    return active
  })
  expect(active).toBe(false)
  await expect.poll(() => app.electronApp.evaluate(() => globalThis.automaticRuleWriteCount)).toBe(2)
  const afterDeniedWrite = await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`
    (async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpAutomaticDownloadRules', '{}')
      return { active: navigator.userActivation.isActive, rules: JSON.parse(store.getters.getYtDlpAutomaticDownloadRules) }
    })()
  `, false))
  expect(afterDeniedWrite.active).toBe(false)
  expect(Object.keys(afterDeniedWrite.rules).sort()).toEqual([ALPHA_CHANNEL_ID, BETA_CHANNEL_ID])
  expect(await app.electronApp.evaluate(() => globalThis.automaticRuleWriteCount)).toBe(2)
  await expect.poll(async () => Object.keys(await savedRules(page)).sort()).toEqual([ALPHA_CHANNEL_ID, BETA_CHANNEL_ID])
})

test('honors a newer rules update from another settings writer', async ({ app, page }) => {
  const { alpha, beta } = await openRules(page)
  await delayNextRuleWrite(app)
  await alpha.getByText('Alpha Channel', { exact: true }).click()
  try {
    await ruleWriteHeld(app)
    await beta.getByText('Beta Channel', { exact: true }).click()
    await expect(beta.locator('.channelRuleOptions')).toBeVisible({ timeout: 1000 })
    await page.evaluate(() => {
      const store = window.$store
      window.externalRuleUpdate = store.dispatch('updateYtDlpAutomaticDownloadRules', '{}')
    })
  } finally {
    await releaseRuleWrite(app)
  }
  await page.evaluate(() => window.externalRuleUpdate)
  await expect(alpha.locator('.channelRuleOptions')).toHaveCount(0)
  await expect(beta.locator('.channelRuleOptions')).toHaveCount(0)
  await expect.poll(() => savedRules(page)).toEqual({})
})

test('preserves an intervening unsubscribe cleanup when the editor changes again', async ({ app, page }) => {
  await page.evaluate(async ({ alphaId, betaId }) => {
    const store = window.$store
    await store.dispatch('updateYtDlpAutomaticDownloadRules', JSON.stringify({
      [alphaId]: { includeVideos: true },
      [betaId]: { includeVideos: true }
    }))
  }, { alphaId: ALPHA_CHANNEL_ID, betaId: BETA_CHANNEL_ID })
  const { alpha, beta } = await openRules(page, 2)
  await delayNextRuleWrite(app)
  await alpha.getByRole('textbox', { name: 'Title includes', exact: true }).fill('First edit')
  try {
    await ruleWriteHeld(app)
    await page.evaluate(betaId => {
      const store = window.$store
      window.cleanupRuleUpdate = store.dispatch('removeChannelFromProfiles', { channelIds: [betaId], profileIds: ['allChannels'] })
    }, BETA_CHANNEL_ID)
    await expect(beta).toHaveCount(0)
    await alpha.getByRole('textbox', { name: 'Title excludes', exact: true }).fill('Later edit')
  } finally {
    await releaseRuleWrite(app)
  }
  await page.evaluate(() => window.cleanupRuleUpdate)
  await expect.poll(() => savedRules(page)).toEqual({
    [ALPHA_CHANNEL_ID]: expect.objectContaining({ titleIncludes: 'First edit', titleExcludes: 'Later edit' })
  })
})

test('does not re-enable a removed rule through a later field edit', async ({ app, page }) => {
  const { alpha } = await openRules(page)
  await delayNextRuleWrite(app)
  await alpha.getByText('Alpha Channel', { exact: true }).click()
  try {
    await ruleWriteHeld(app)
    await page.evaluate(() => {
      const store = window.$store
      window.externalRuleUpdate = store.dispatch('updateYtDlpAutomaticDownloadRules', '{}')
    })
    await alpha.getByRole('textbox', { name: 'Title includes', exact: true }).fill('Later edit')
  } finally {
    await releaseRuleWrite(app)
  }
  await page.evaluate(() => window.externalRuleUpdate)
  await expect(alpha.locator('.channelRuleOptions')).toHaveCount(0)
  await expect.poll(() => savedRules(page)).toEqual({})
})

test('restores the last saved channel rules when a later edit fails', async ({ app, page }) => {
  const { alpha, beta } = await openRules(page)
  await app.electronApp.evaluate(({ ipcMain }, upsert) => {
    const original = ipcMain._invokeHandlers.get('db-settings')
    let writes = 0
    ipcMain.removeHandler('db-settings')
    ipcMain.handle('db-settings', async (event, request) => {
      if (request.action === upsert && request.data._id === 'ytDlpAutomaticDownloadRules') {
        if (++writes === 2) throw new Error('Fixture disk failure')
        await new Promise(resolve => { globalThis.releaseAutomaticDownloadWrite = resolve })
      }
      return original(event, request)
    })
  }, DBActions.GENERAL.UPSERT)
  await alpha.getByText('Alpha Channel', { exact: true }).click()
  await ruleWriteHeld(app)
  await expect(alpha.locator('.channelRuleOptions')).toBeVisible({ timeout: 1000 })
  await beta.getByText('Beta Channel', { exact: true }).click()
  await expect(beta.locator('.channelRuleOptions')).toBeVisible({ timeout: 1000 })
  await releaseRuleWrite(app)
  await expect(beta.getByRole('checkbox', { name: 'Beta Channel', exact: true })).not.toBeChecked()
  await expect(beta.locator('.channelRuleOptions')).toHaveCount(0)
  await expect(alpha.getByRole('checkbox', { name: 'Alpha Channel', exact: true })).toBeChecked()
  await expect(alpha.locator('.channelRuleOptions')).toBeVisible()
  await expect.poll(async () => Object.keys(await savedRules(page))).toEqual([ALPHA_CHANNEL_ID])
})
