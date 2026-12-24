import { test, expect, goToSettingsSection } from '../../helpers/app.mjs'

const claimId = digit => digit.repeat(40)
const [KEPT, DROPPED, DELETED, LATER, LOCAL] = ['a', 'b', 'c', 'd', 'e'].map(claimId)
const SSO = 'https://sso.odysee.com/auth/realms/Users/protocol/openid-connect'

const followed = id => ({ platform: 'odysee', id, name: `Channel ${id[0]}`, url: `https://odysee.com/@Channel-${id[0]}:${id[0]}` })
const followedIds = page => page.evaluate(() => window.$store.getters.getFollowedChannels.map(channel => channel.id))
const account = page => page.evaluate(() => window.$store.getters.getOdyseeAccount)

/**
 * Answers the requests of the account and of the feed, which has no uploads.
 * @param {import('@playwright/test').Page} page
 */
async function mockOdysee(page) {
  const odysee = { follows: [], reads: 0, ended: false, tokens: 0, tokenRequests: [], revoked: [], renewal: Promise.resolve() }
  const issueToken = () => ({
    access_token: `access-${++odysee.tokens}`,
    refresh_token: `refresh-${odysee.tokens}`,
    // Expires before the next sync, which then has to renew it
    expires_in: 30
  })
  await page.route(`${SSO}/auth/device`, route => route.fulfill({
    json: { device_code: 'device', user_code: 'ABCD-EFGH', expires_in: 600, interval: 1 }
  }))
  await page.route(`${SSO}/token`, async route => {
    const form = Object.fromEntries(new URLSearchParams(route.request().postData()))
    odysee.tokenRequests.push(form)
    if (form.device_code) {
      // Approved on the second poll
      return route.fulfill(odysee.tokenRequests.length < 2
        ? { status: 400, json: { error: 'authorization_pending' } }
        : { json: issueToken() })
    }
    await odysee.renewal
    return route.fulfill(odysee.ended ? { status: 400, json: { error: 'invalid_grant' } } : { json: issueToken() })
  })
  await page.route(`${SSO}/userinfo`, route => route.fulfill({ json: { email: 'viewer@example.test' } }))
  await page.route(`${SSO}/revoke`, route => {
    odysee.revoked.push(new URLSearchParams(route.request().postData()).get('token'))
    return route.fulfill({ status: 200, body: '' })
  })
  await page.route(url => url.href.startsWith('https://api.na-backend.odysee.com/api/v1/proxy'), route => {
    const { method, params } = route.request().postDataJSON()
    if (method === 'preference_get') {
      odysee.reads++
      if (route.request().headers().authorization !== `Bearer access-${odysee.tokens}`) {
        return route.fulfill({ json: { error: { code: -32080, message: 'authentication token missing' } } })
      }
      const following = odysee.follows.map(id => ({ uri: `lbry://@Channel-${id[0]}#${id}` }))
      return route.fulfill({ json: { result: { shared: { value: { following, subscriptions: following.map(({ uri }) => uri) } } } } })
    }
    const channels = params.claim_type?.includes('channel') ? params.claim_ids.filter(id => id !== DELETED) : []
    return route.fulfill({
      json: {
        result: {
          items: channels.map(id => ({ value_type: 'channel', claim_id: id, name: `@Channel-${id[0]}`, canonical_url: `lbry://@Channel-${id[0]}#${id[0]}`, value: { title: `Channel ${id[0]}` } })),
          total_pages: 1
        }
      }
    })
  })
  return odysee
}

test.describe('Signing in to Odysee', () => {
  // An earlier sign-in left the sync on, which must not carry over
  test.use({ seed: { settings: { followedChannels: [followed(LOCAL)], odyseeAccountSyncFollows: true } } })

  test('follows the channels of the account here once sync is on, and syncs later changes from it', async ({ page }) => {
    const odysee = await mockOdysee(page)
    odysee.follows = [KEPT, DROPPED, DELETED]

    const section = await goToSettingsSection(page, 'odysee-account')
    await section.getByRole('button', { name: 'Sign in', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Sign in' })
    await dialog.getByRole('button', { name: 'Sign in anyway', exact: true }).click()
    await expect(dialog.getByText('ABCD-EFGH', { exact: true })).toBeVisible()
    await expect(dialog).toBeHidden()
    await expect(section.getByText('viewer@example.test', { exact: true })).toBeVisible()

    // Signing in alone follows nothing, and doesn't even read the follows
    const syncNow = section.getByRole('button', { name: 'Sync now', exact: true })
    await expect(syncNow).toBeDisabled()
    await page.evaluate(() => navigator.locks.request('opentubex-odysee-sync', () => {}))
    expect(odysee.reads).toBe(0)
    expect(await followedIds(page)).toEqual([LOCAL])

    await section.locator('label.switch-label').filter({ hasText: 'Sync followed channels from Odysee' }).click()
    // The deleted channel stays on Odysee's list, and the one followed only here stays too
    await expect.poll(() => followedIds(page)).toEqual([LOCAL, KEPT, DROPPED])

    // Unfollowed here only, which the next sync must not undo
    await page.evaluate(id => window.$store.dispatch('updateFollowedChannels', channels => channels.filter(channel => channel.id !== id)), KEPT)
    odysee.follows = [KEPT, DELETED, LATER]
    await syncNow.click()
    await expect.poll(() => followedIds(page)).toEqual([LOCAL, LATER])

    // An account that suddenly follows no one is more likely a failed read
    odysee.follows = []
    await expect(syncNow).toBeEnabled()
    const syncs = odysee.tokenRequests.length
    await syncNow.click()
    await expect.poll(() => odysee.tokenRequests.length).toBeGreaterThan(syncs)
    await expect(syncNow).toBeEnabled()
    expect(await followedIds(page)).toEqual([LOCAL, LATER])

    // Signing out while a sync renews the tokens, which must not sign back in
    let renew
    odysee.renewal = new Promise(resolve => { renew = resolve })
    const renewals = odysee.tokenRequests.length
    await syncNow.click()
    await expect.poll(() => odysee.tokenRequests.length).toBeGreaterThan(renewals)
    const { refreshToken } = await account(page)
    await section.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(section.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    expect(await account(page)).toBeNull()
    await expect.poll(() => odysee.revoked).toEqual([refreshToken])
    // The tokens the sync gets now end too
    const renewedToken = `refresh-${odysee.tokens + 1}`
    renew()
    await expect.poll(() => odysee.revoked).toEqual([refreshToken, renewedToken])
    await page.evaluate(() => navigator.locks.request('opentubex-odysee-sync', () => {}))
    expect(await account(page)).toBeNull()
    expect(await followedIds(page)).toEqual([LOCAL, LATER])
  })
})

test.describe('An Odysee sign-in that ended', () => {
  test.use({
    seed: {
      settings: {
        followedChannels: [followed(KEPT)],
        odyseeAccount: { accessToken: 'old', refreshToken: 'old', expiresAt: 0, email: 'viewer@example.test', signInId: 'test-sign-in' },
        odyseeAccountSyncFollows: true,
        // Synced a moment ago, so the start of the app doesn't sync
        odyseeAccountSyncState: { key: 'test-sign-in', follows: [KEPT], syncedAt: Date.now() }
      }
    }
  })

  test('signs out and keeps the followed channels', async ({ page }) => {
    const odysee = await mockOdysee(page)
    odysee.ended = true

    const section = await goToSettingsSection(page, 'odysee-account')
    await section.getByRole('button', { name: 'Sync now', exact: true }).click()
    await expect(section.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await expect(page.getByText('Odysee ended the sign-in.', { exact: false }).first()).toBeVisible()
    expect(await account(page)).toBeNull()
    expect(await followedIds(page)).toEqual([KEPT])
  })
})
