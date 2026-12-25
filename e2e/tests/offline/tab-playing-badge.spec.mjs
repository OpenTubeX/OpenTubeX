import { readFile } from 'node:fs/promises'
import { test, expect } from '../../helpers/app.mjs'
import { expectTabStripSettled } from '../../helpers/tabs.mjs'

test.use({
  seed: {
    settings: {
      iconPack: 'remix',
      baseTheme: 'system',
    }
  }
})

test('keeps tab identities visible with corner playback badges', async ({ page }) => {
  const avatar = await readFile(new URL('../../fixtures/media/avatar.png', import.meta.url))
  const ids = await page.evaluate(async avatarDataUrl => {
    const tabs = []
    for (const [index, title] of ['Night drive mix', 'Live concert'].entries()) {
      const tab = await window.ftElectron.tabs.create({
        route: `/watch/badge${index}aaaaa`,
        title,
        makeActive: false,
        lazyLoad: true,
        ...(index === 0 ? { avatarDataUrl } : {})
      })
      tabs.push(tab.id)
    }
    return tabs
  }, `data:image/png;base64,${avatar.toString('base64')}`)
  const tabs = ids.map(id => page.locator(`.tabBar .tab[data-tab-id="${id}"]`))
  const identities = [tabs[0].locator('img.tabAvatar'), tabs[1].locator('.tabPageIcon')]
  for (const identity of identities) await expect(identity).toBeVisible()
  await expectTabStripSettled(page)
  const initialTitleBounds = await Promise.all(tabs.map(tab => tab.locator('.tabTitleText').boundingBox()))

  await page.evaluate(ids => ids.forEach(id => window.ftElectron.tabs.setPlaybackState('playing', id)), ids)
  for (const [index, tab] of tabs.entries()) {
    await expect(tab.locator('.playingBadge')).toBeVisible()
    await expect(identities[index]).toBeVisible()
    expect(await tab.locator('.tabTitleText').boundingBox()).toEqual(initialTitleBounds[index])
  }

  await page.evaluate(id => window.ftElectron.tabs.setPinned(id, true), ids[0])
  await expect(tabs[0]).toHaveClass(/pinned/)
  await expect(tabs[0].locator('.tabIconContainer .pinBadge')).toBeVisible()
  await expect(tabs[0].locator('.pinIcon')).toHaveCount(1)
  await expect(tabs[1].locator('.pinIcon')).toHaveCount(0)
  for (const position of ['left', 'top']) {
    await page.evaluate(position => window.$store.dispatch('updateTabBarPosition', position), position)
    for (const [index, tab] of tabs.entries()) {
      await expect(identities[index]).toBeVisible()
      await expect(tab.locator('.playingBadge')).toBeVisible()
    }
  }

  await page.evaluate(id => window.ftElectron.tabs.setLoading(true, id), ids[0])
  await expect(tabs[0].locator('.tabLoadingLine')).toBeVisible()
  await expect(tabs[0].locator('.playingBadge')).toBeVisible()
  await expect(identities[0]).toBeVisible()
  await page.evaluate(id => window.ftElectron.tabs.setLoading(false, id), ids[0])
  await expect(tabs[0].locator('.tabLoadingLine')).toHaveCount(0)
  await expect(tabs[0].locator('.playingBadge')).toBeVisible()
  await expect(identities[0]).toBeVisible()

  await page.evaluate(ids => ids.forEach(id => window.ftElectron.tabs.setPlaybackState('paused', id)), ids)
  for (const [index, tab] of tabs.entries()) {
    await expect(tab.locator('.playingIcon')).toHaveCount(0)
    await expect(identities[index]).toBeVisible()
  }
  await page.evaluate(async ids => {
    const store = window.$store
    await store.dispatch('updateShowTabIcons', false)
    ids.forEach(id => window.ftElectron.tabs.setPlaybackState('playing', id))
  }, ids)
  for (const tab of tabs) {
    await expect(tab.locator('.tabIconContainer')).toHaveCount(0)
    await expect(tab.locator('.playingIcon')).toBeVisible()
    await expect(tab.locator('.playingBadge')).toHaveCount(0)
  }
  await expect(tabs[0].locator('.pinIcon')).toBeVisible()
  await expect(tabs[0].locator('.pinBadge')).toHaveCount(0)
})
