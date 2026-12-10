import { test, expect, goTo } from '../../helpers/app.mjs'

function playlist(_id, playlistName, createdAt) {
  return { _id, playlistName, description: '', videos: [], createdAt, lastUpdatedAt: createdAt }
}

test.use({
  seed: {
    settings: { userPlaylistsSortBy: 'name_ascending' },
    playlists: [
      playlist('lecture-notes', 'Lecture Notes', 1),
      playlist('lofi-beats', 'Lofi Beats', 2),
      playlist('road-trip', 'Road Trip', 3),
    ],
  }
})

const groups = page => page.getByRole('tablist', { name: 'Groups' })
const shownPlaylists = page => page.locator('#userPlaylistsList .ft-list-item .title')

test('playlist groups filter the playlists page, and deleting one keeps its playlists', async ({ page }) => {
  await goTo(page, 'userplaylists')
  await expect(shownPlaylists(page)).toHaveText(['Lecture Notes', 'Lofi Beats', 'Road Trip'])
  await expect(groups(page)).toHaveCount(0)

  // Without groups, a heading button replaces the group bar
  await expect(page.locator('.playlistGroupBar')).toHaveCount(0)
  await page.getByRole('button', { name: 'New Group' }).click()
  const editor = page.getByRole('dialog', { name: 'New Group' })
  await editor.getByRole('textbox', { name: 'Group Name' }).fill('Music')
  await editor.locator('label', { hasText: 'Lofi Beats' }).click()
  await expect(editor.getByRole('checkbox', { name: 'Lofi Beats' })).toBeChecked()
  await editor.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(editor).toHaveCount(0)

  // The new group is selected, and its tab takes the focus from the removed heading button
  await expect(groups(page).getByRole('tab', { name: 'Music' })).toHaveAttribute('aria-selected', 'true')
  await expect(groups(page).getByRole('tab', { name: 'Music' })).toBeFocused()
  await expect(shownPlaylists(page)).toHaveText(['Lofi Beats'])

  await groups(page).getByRole('tab', { name: 'Ungrouped' }).click()
  await expect(shownPlaylists(page)).toHaveText(['Lecture Notes', 'Road Trip'])

  // A playlist's menu adds it to a group
  await page.locator('#userPlaylistsList .ft-list-item').filter({ hasText: 'Road Trip' }).locator('.title').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
  await menu.getByRole('menuitem', { name: 'Groups', exact: true }).click()
  const musicItem = menu.getByRole('menuitemcheckbox', { name: 'Music', exact: true })
  await expect(musicItem).toHaveAttribute('aria-checked', 'false')
  await musicItem.click()
  await expect(shownPlaylists(page)).toHaveText(['Lecture Notes'])

  await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylistGroupList.map(group => ({
    name: group.name,
    playlistIds: group.playlistIds,
  })))).toEqual([{ name: 'Music', playlistIds: ['lofi-beats', 'road-trip'] }])

  await groups(page).getByRole('tab', { name: 'Music' }).click()
  await expect(shownPlaylists(page)).toHaveText(['Lofi Beats', 'Road Trip'])

  await page.getByRole('button', { name: 'Edit Group' }).click()
  const groupEditor = page.getByRole('dialog', { name: 'Edit Group' })
  await groupEditor.getByRole('button', { name: 'Delete Group' }).click()
  await page.getByRole('dialog', { name: 'Delete Group' }).getByRole('button', { name: 'Yes, Delete' }).click()

  await expect(groups(page)).toHaveCount(0)
  // The heading button takes the focus of the removed bar
  await expect(page.getByRole('button', { name: 'New Group' })).toBeFocused()
  await expect(shownPlaylists(page)).toHaveText(['Lecture Notes', 'Lofi Beats', 'Road Trip'])
  await expect.poll(() => page.evaluate(() => window.$store.getters.getAllPlaylists.length)).toBe(3)
})
