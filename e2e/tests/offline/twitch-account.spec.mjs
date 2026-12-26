import { test, expect, goToSettingsSection } from '../../helpers/app.mjs'

const ACCESS_TOKEN = 'e2etwitchaccesstoken0000000000'

test('signs in to Twitch with a code, and signing out ends the sign-in at Twitch', async ({ page }) => {
  await page.route('https://id.twitch.tv/oauth2/device', route => route.fulfill({
    json: { device_code: 'device', expires_in: 1800, interval: 1, user_code: 'ABCDEFGH', verification_uri: 'https://www.twitch.tv/activate' }
  }))
  let polls = 0
  await page.route('https://id.twitch.tv/oauth2/token', route => {
    expect(new URLSearchParams(route.request().postData()).get('device_code')).toBe('device')
    // Approved on the second poll
    return route.fulfill(++polls < 2
      ? { status: 400, json: { status: 400, message: 'authorization_pending' } }
      : { json: { access_token: ACCESS_TOKEN, refresh_token: 'refresh', scope: ['chat:read'], token_type: 'bearer' } })
  })
  await page.route('https://api.twitch.tv/helix/users', route => {
    expect(route.request().headers().authorization).toBe(`Bearer ${ACCESS_TOKEN}`)
    return route.fulfill({ json: { data: [{ id: '42', login: 'exampleviewer', display_name: 'ExampleViewer', profile_image_url: '' }] } })
  })
  const revoked = []
  await page.route('https://id.twitch.tv/oauth2/revoke', route => {
    revoked.push(new URLSearchParams(route.request().postData()).get('token'))
    return route.fulfill({ status: 200, body: '' })
  })
  const account = () => page.evaluate(() => window.$store.getters.getTwitchAccount)

  const section = await goToSettingsSection(page, 'twitch-account')
  await section.getByRole('button', { name: 'Sign in', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Sign in' })
  await dialog.getByRole('button', { name: 'Sign in anyway', exact: true }).click()
  await expect(dialog.getByText('ABCDEFGH', { exact: true })).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(section.getByText('ExampleViewer', { exact: true })).toBeVisible()
  expect(await account()).toEqual({ accessToken: ACCESS_TOKEN, id: '42', login: 'exampleviewer', name: 'ExampleViewer', signInId: expect.any(String) })
  // Follows only sync once the user turns it on
  await expect(section.getByRole('checkbox', { name: 'Sync followed channels with Twitch' })).not.toBeChecked()

  await section.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(section.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  expect(await account()).toBeNull()
  expect(revoked).toEqual([ACCESS_TOKEN])
})
