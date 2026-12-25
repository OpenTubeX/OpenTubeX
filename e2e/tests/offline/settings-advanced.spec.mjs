import { DBActions } from '../../../src/constants.js'
import { chooseSelectOption, test, expect, goToSettingsSection, latestSettings, readDatastore } from '../../helpers/app.mjs'

test.describe('settings', () => {
  test('keeps each external tool grouped when its source changes', async ({ app, page }) => {
    await app.electronApp.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('yt-dlp-get-info')
      ipcMain.handle('yt-dlp-get-info', (_event, options) => ({
        ytDlp: {
          source: options.ytDlpSource,
          available: true,
          version: '2026.08.19',
          supportedBrowsers: []
        },
        ffmpeg: { source: options.ffmpegSource, available: true, version: '8.0' },
        ffprobe: { source: options.ffmpegSource, available: true, version: '8.0' }
      }))
    })

    const advanced = await goToSettingsSection(page, 'external-software')
    const externalSoftware = advanced.locator('.settingsSection').filter({
      has: page.getByRole('heading', { name: 'External software', exact: true })
    })
    const tools = externalSoftware.locator('.externalSoftwareTool')
    const ytDlpTool = tools.nth(0)
    const ffmpegTool = tools.nth(1)

    await expect(tools.locator('.externalSoftwareToolTitle')).toHaveText([
      'yt-dlp',
      'FFmpeg / FFprobe'
    ])
    await expect(ytDlpTool.getByRole('combobox', { name: 'yt-dlp source' })).toBeVisible()
    await expect(ytDlpTool.getByLabel('yt-dlp executable')).toBeVisible()
    await expect(ffmpegTool.getByRole('combobox', { name: 'FFmpeg source' })).toBeVisible()
    await expect(ffmpegTool.getByLabel('FFmpeg executable')).toBeVisible()
    await expect(ffmpegTool.locator('.externalSoftwareToolStatus')).toHaveText(
      'Detected FFmpeg/FFprobe version: 8.0'
    )

    const ytDlpSource = ytDlpTool.locator('.select').filter({ hasText: 'yt-dlp source' })
    const ffmpegSource = ffmpegTool.locator('.select').filter({ hasText: 'FFmpeg source' })

    await chooseSelectOption(ytDlpSource.locator('select'), 'managed')
    await expect(ytDlpTool.getByRole('combobox', { name: 'yt-dlp channel' })).toBeVisible()
    await expect(ytDlpTool.getByLabel('yt-dlp executable')).toHaveCount(0)
    await expect(ytDlpTool.getByRole('button', { name: 'Update yt-dlp' })).toBeVisible()
    await expect(ffmpegTool.getByLabel('FFmpeg executable')).toBeVisible()

    await chooseSelectOption(ffmpegSource.locator('select'), 'managed')
    await expect(ffmpegTool.getByLabel('FFmpeg executable')).toHaveCount(0)
    await expect(ffmpegTool.getByRole('button', { name: 'Update FFmpeg and FFprobe' })).toBeVisible()
    await expect(externalSoftware.getByRole('combobox', { name: 'Managed tool updates' })).toBeVisible()
  })

  test('sets executable paths only through the native picker', async ({ app, page }) => {
    await app.electronApp.evaluate(({ dialog, ipcMain }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['/opt/tools/yt-dlp'] })
      ipcMain.removeHandler('yt-dlp-get-info')
      ipcMain.handle('yt-dlp-get-info', (_event, options) => ({
        ytDlp: { source: options.ytDlpSource, available: true, version: '2026.08.19', supportedBrowsers: [] },
        ffmpeg: { source: options.ffmpegSource, available: true, version: '8.0' },
        ffprobe: { source: options.ffmpegSource, available: true, version: '8.0' }
      }))
    })
    const savedYtDlpPath = () => page.evaluate(async (findAction) => (
      await window.ftElectron.dbSettings(findAction)).find(({ _id }) => _id === 'ytDlpPath')?.value ?? '',
    DBActions.GENERAL.FIND)

    const advanced = await goToSettingsSection(page, 'external-software')
    const ytDlpTool = advanced.locator('.externalSoftwareTool').nth(0)
    const path = ytDlpTool.getByLabel('yt-dlp executable')
    await expect(path).toHaveAttribute('readonly', '')
    await ytDlpTool.getByRole('button', { name: 'Browse' }).click()
    await expect(path).toHaveValue('/opt/tools/yt-dlp')
    await expect.poll(savedYtDlpPath).toBe('/opt/tools/yt-dlp')

    // A renderer write does not reach the datastore.
    await page.evaluate(upsertAction => window.ftElectron.dbSettings(upsertAction, { _id: 'ytDlpPath', value: '/bin/sh' }), DBActions.GENERAL.UPSERT)
    expect(await savedYtDlpPath()).toBe('/opt/tools/yt-dlp')

    await ytDlpTool.getByRole('button', { name: 'Use default' }).click()
    await expect(path).toHaveValue('')
    await expect.poll(savedYtDlpPath).toBe('')
  })

  test('shows yt-dlp browsers dynamically and centers the optional profile field', async ({ app, page }) => {
    await app.electronApp.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('yt-dlp-get-info')
      ipcMain.handle('yt-dlp-get-info', (_event, options) => ({
        ytDlp: {
          source: options.ytDlpSource,
          available: true,
          version: 'test',
          supportedBrowsers: ['firefox', 'vivaldi']
        },
        ffmpeg: { source: options.ffmpegSource, available: true, version: 'test' },
        ffprobe: { source: options.ffmpegSource, available: true, version: 'test' }
      }))
    })

    const advanced = await goToSettingsSection(page, 'external-software')
    const authentication = advanced.locator('.settingsSection').filter({
      has: page.getByRole('heading', { name: 'yt-dlp cookies', exact: true })
    })
    const cookieSource = authentication.locator('.restrictedPlaybackAuthSource select')
    const cookieUses = authentication.getByRole('combobox', { name: 'Use cookies for' })
    const authenticationHint = authentication.locator('.restrictedPlaybackAuthHint')
    const accountRestrictionWarning = authentication.locator(
      '.restrictedPlaybackAuthHint strong'
    )

    await expect(cookieSource.locator('option')).toHaveText(['None', 'File', 'Browser'])
    await expect(cookieSource).toHaveValue('none')
    // Without a cookie source, there is nothing to use the cookies for.
    await expect(cookieUses).toHaveCount(0)
    await expect(authenticationHint).toHaveText(
      'By default, OpenTubeX only passes these cookies to yt-dlp after you choose "Try with configured cookies" on an age-restricted or members-only video. Using yt-dlp with a Google account can lead to temporary or permanent account restrictions.'
    )
    await expect(accountRestrictionWarning).toHaveText(
      'Using yt-dlp with a Google account can lead to temporary or permanent account restrictions.'
    )

    await chooseSelectOption(cookieSource, 'browser')
    await expect(cookieUses).toContainText('Downloads')

    const browser = authentication.locator('.restrictedPlaybackAuthDetail select')
    await expect(browser.locator('option')).toHaveText([
      'Select a browser',
      'Firefox',
      'Vivaldi'
    ])
    await chooseSelectOption(browser, 'firefox')

    const profile = authentication.getByPlaceholder('Profile name or path')
    // Profile folders come only from the folder picker.
    await profile.fill('/tmp/firefox-profile')
    await expect(authentication.getByText('Enter a profile name, or choose a profile folder with the folder button.')).toBeVisible()
    await profile.fill('default-release')
    await expect(authentication.getByText('Enter a profile name, or choose a profile folder with the folder button.')).toHaveCount(0)
    await cookieUses.click()
    for (const use of ['Playback', 'Downloads', 'Subtitles']) {
      await page.getByRole('option', { name: use, exact: true }).click()
    }
    await page.keyboard.press('Escape')
    await expect(cookieUses).toContainText('Playback, Subtitles')

    await expect.poll(async () => {
      const settings = latestSettings(
        readDatastore(app.userDataDir, 'settings')
      )
      return {
        mode: settings.ytDlpPlaybackAuthMode,
        browser: settings.ytDlpPlaybackCookiesBrowser,
        profile: settings.ytDlpPlaybackCookiesBrowserProfile,
        uses: settings.ytDlpCookieUses
      }
    }).toEqual({
      mode: 'browser',
      browser: 'firefox',
      profile: 'default-release',
      uses: ['playback', 'subtitles']
    })
  })
})

test.describe('Downloads placement migration', () => {
  test.use({ seed: { settings: { moveDownloadsToQuickSettings: false } } })

  test('preserves an existing app header placement choice', async ({ app }) => {
    await expect.poll(() => app.page.evaluate(async (findAction) => {
      const settings = Object.fromEntries(
        (await window.ftElectron.dbSettings(findAction)).map(({ _id, value }) => [_id, value])
      )
      return {
        legacyPlacement: settings.moveDownloadsToQuickSettings,
        headerPlacement: settings.moveDownloadsToAppHeader
      }
    }, DBActions.GENERAL.FIND)).toEqual({
      legacyPlacement: undefined,
      headerPlacement: true
    })

    await expect(app.page.locator('.topNav .downloadsButton')).toBeVisible()
  })
})
