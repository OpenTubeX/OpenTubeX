import { test, expect, chooseSelectOption, expectPageScrollWithinRenderedRange, goTo, latestSettings, readDatastore, scrollPageToEnd } from '../../helpers/app.mjs'
import { openMockedVideo, seekAsViewer } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
      enableTimestampNotes: true,
    }
  }
})

test('saves timestamp notes and manages them on the Notes page', async ({ app, page }) => {
  test.setTimeout(120_000)
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)

  // N pauses the video and opens the note prompt
  await page.locator('.ftVideoPlayer').hover()
  await page.keyboard.press('n')
  const prompt = page.getByRole('dialog', { name: /^Note at / })
  await expect(prompt).toBeVisible()
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  await prompt.getByRole('textbox', { name: 'Note' }).fill('First idea\nwith a second line')
  await prompt.getByRole('textbox', { name: 'Note' }).press('Control+Enter')
  await expect(prompt).toBeHidden()
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)

  await page.keyboard.press('n')
  await prompt.getByRole('textbox', { name: 'Note' }).fill('Other thought')
  await prompt.getByRole('button', { name: 'Save' }).click()
  await expect(prompt).toBeHidden()
  // The confirmation leads to the notes in a new tab
  await page.locator('.toast-holder').getByRole('button', { name: 'Show notes' }).last().click()

  // The notes persist with the settings
  await expect.poll(() => (latestSettings(readDatastore(app.userDataDir, 'settings')).timestampNotes ?? []).map(note => note.text))
    .toEqual(['First idea\nwith a second line', 'Other thought'])
  const notesPage = page.locator('.notesPage')
  const group = notesPage.locator('.noteGroup')
  await expect(group).toHaveCount(1)
  await group.getByRole('button', { name: '2 notes' }).click()
  const notes = group.locator('.note')
  await expect(notes).toHaveCount(2)
  await expect(notes.first().locator('.noteText')).toHaveText('First idea\nwith a second line')

  // Editing keeps the note's moment
  await notes.nth(1).getByRole('button', { name: 'Edit note' }).click()
  const editor = page.getByRole('dialog', { name: /^Note at / })
  await expect(editor.getByRole('textbox', { name: 'Note' })).toHaveValue('Other thought')
  await editor.getByRole('textbox', { name: 'Note' }).fill('Edited thought')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(notes.nth(1).locator('.noteText')).toHaveText('Edited thought')

  // A note deleted elsewhere keeps the editor and its draft, also when this
  // window still shows the note
  await notes.nth(1).getByRole('button', { name: 'Edit note' }).click()
  await editor.getByRole('textbox', { name: 'Note' }).fill('Draft to keep')
  const savedBefore = await page.evaluate(async () => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    const before = JSON.parse(JSON.stringify(store.getters.getTimestampNotes))
    await store.dispatch('updateTimestampNotes', notes => notes.filter(note => note.text !== 'Edited thought'))
    store.commit('setTimestampNotes', before)
    return before
  })
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast-holder').getByText('Could not save the note because it was deleted elsewhere')).toBeVisible()
  await expect(editor.getByRole('textbox', { name: 'Note' })).toHaveValue('Draft to keep')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await expect(editor).toBeHidden()
  // Restore the note for the steps below
  await page.evaluate((notes) => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    return store.dispatch('updateTimestampNotes', notes)
  }, savedBefore)
  await expect.poll(() => (latestSettings(readDatastore(app.userDataDir, 'settings')).timestampNotes ?? []).map(note => note.text))
    .toEqual(['First idea\nwith a second line', 'Edited thought'])

  // Searching note text shows only the matching notes
  await notesPage.getByRole('searchbox', { name: 'Search notes' }).fill('edited')
  await expect(notes).toHaveCount(1)
  await notesPage.getByRole('searchbox', { name: 'Search notes' }).fill('no such note')
  await expect(notesPage.getByText('No notes match your search.')).toBeVisible()
  await notesPage.getByRole('searchbox', { name: 'Search notes' }).fill('')

  // Deleting can be undone
  await notes.nth(1).getByRole('button', { name: 'Delete' }).click()
  await expect(notes).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(notes).toHaveCount(2)

  // Deleting a selection asks first
  const deleteSelection = async () => {
    await notesPage.locator('.notesToolbar').getByText('Select all').click()
    await expect(notesPage.locator('.selectedCount')).toHaveText(/\b2\b/)
    await notesPage.locator('.selectionActions').getByRole('button', { name: 'Delete' }).click()
  }
  await deleteSelection()
  // Undo restores a note as it was deleted, with an edit another window saved
  // while the confirmation was open
  await page.evaluate(() => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    return store.dispatch('updateTimestampNotes', notes => notes.map(note =>
      note.text === 'Edited thought' ? { ...note, text: 'Edited elsewhere', updatedAt: Date.now() } : note))
  })
  await page.getByRole('dialog', { name: 'Delete 2 notes?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(notesPage.getByText(/^No notes yet/)).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => (latestSettings(readDatastore(app.userDataDir, 'settings')).timestampNotes ?? []).map(note => note.text).sort())
    .toEqual(['Edited elsewhere', 'First idea\nwith a second line'])

  await deleteSelection()
  await page.getByRole('dialog', { name: 'Delete 2 notes?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(notesPage.getByText(/^No notes yet/)).toBeVisible()
  await expect.poll(() => latestSettings(readDatastore(app.userDataDir, 'settings')).timestampNotes).toEqual([])
})

test.describe('without autoplay', () => {
  test.use({
    seed: {
      settings: {
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true,
        enableTimestampNotes: true,
        autoplayVideos: false,
      }
    }
  })

  test('opens the video at the moment of a note', async ({ app, page }) => {
    test.setTimeout(120_000)
    await mockPlayableWatchPage(app, page)
    await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      return store.dispatch('updateTimestampNotes', [{
        id: 'note',
        videoId: 'jNQXAC9IVRw',
        externalUrl: '',
        title: 'Placeholder video',
        channelName: 'Placeholder channel',
        thumbnail: '',
        seconds: 12,
        text: 'A moment',
        createdAt: 1,
        updatedAt: 1,
      }])
    })
    await goTo(page, 'notes')
    const group = page.locator('.noteGroup')
    await expect(group.locator('.noteGroupTitle')).toHaveText('Placeholder video')
    await group.getByRole('button', { name: '1 note' }).click()
    await group.getByRole('link', { name: '0:12' }).click()
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
    // Without autoplay, only the note's moment can put the video there
    const video = page.locator('.tabContent[aria-hidden="false"] video')
    await expect.poll(() => video.evaluate(element => element.readyState > 0 && Math.round(element.currentTime)).catch(() => false), { timeout: 60_000 })
      .toBe(12)
  })
})

test('adds markers without pausing and shows them on the seek bar and the Notes page', async ({ app, page }) => {
  test.setTimeout(120_000)
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')
  const savedNotes = () => latestSettings(readDatastore(app.userDataDir, 'settings')).timestampNotes ?? []

  // A marker saves the moment and keeps playing
  await player.hover()
  await page.keyboard.press('Shift+M')
  await expect(page.locator('.toast-holder').getByText(/^Marker added at /)).toBeVisible()
  expect(await video.evaluate(element => element.paused)).toBe(false)
  await expect.poll(() => savedNotes().map(note => note.text)).toEqual([''])

  // Undo keeps a marker that another window added a note to meanwhile
  const setMarkerText = text => page.evaluate((text) => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    return store.dispatch('updateTimestampNotes', notes => notes.map(note => ({ ...note, text, updatedAt: note.updatedAt + 1 })))
  }, text)
  await setMarkerText('Added elsewhere')
  await page.locator('.toast-holder').getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.toast-holder').getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect.poll(() => savedNotes().map(note => note.text)).toEqual(['Added elsewhere'])
  await setMarkerText('')
  await expect.poll(() => savedNotes().map(note => note.text)).toEqual([''])

  // Pressing again at the same moment keeps a single marker
  await video.evaluate(element => element.pause())
  const markerSeconds = savedNotes()[0].seconds
  await video.evaluate(seekAsViewer, markerSeconds + 1)
  await page.keyboard.press('Shift+M')
  await expect(page.locator('.toast-holder').getByText(/^Already marked at /)).toBeVisible()
  expect(savedNotes()).toHaveLength(1)

  // The seek bar shows it, and clicking it goes back to its moment
  await video.evaluate(seekAsViewer, markerSeconds + 8)
  await player.hover()
  const dot = player.locator('.timestampNoteMarker')
  await expect(dot).toHaveCount(1)
  await dot.click()
  await expect.poll(() => video.evaluate(element => Math.floor(element.currentTime))).toBe(markerSeconds)

  // A marker keeps the keyboard focus when another window changes the notes,
  // which rebuilds the markers
  await dot.focus()
  await dot.evaluate((element) => { element.dataset.replaced = 'no' })
  await setMarkerText('')
  await expect(dot).not.toHaveAttribute('data-replaced')
  await expect(dot).toBeFocused()

  // The Notes page lists it as a marker, which a note can be added to. The
  // watch page hides the side navigation.
  await page.getByRole('link', { name: 'Go to Subscriptions' }).click()
  await goTo(page, 'notes')
  const notesPage = page.locator('.notesPage')
  const group = notesPage.locator('.noteGroup')
  await group.getByRole('button', { name: '1 note' }).click()
  const note = group.locator('.note')
  await expect(note.locator('.noteMarker')).toHaveText('Marker')
  // Only markers lack text, so showing only notes leaves nothing
  const typeFilter = notesPage.locator('.notesFilters select').first()
  await chooseSelectOption(typeFilter, 'notes')
  await expect(group).toHaveCount(0)
  await chooseSelectOption(typeFilter, 'markers')
  await expect(note).toHaveCount(1)
  await chooseSelectOption(typeFilter, 'all')
  await note.getByRole('button', { name: 'Add note' }).click()
  const editor = page.getByRole('dialog', { name: /^Note at / })
  await editor.getByRole('textbox', { name: 'Note' }).fill('Worth rewatching')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(note.locator('.noteText')).toHaveText('Worth rewatching')
  await expect.poll(() => savedNotes().map(entry => [entry.seconds, entry.text])).toEqual([[markerSeconds, 'Worth rewatching']])
})

test.describe('Notes page scroll range', () => {
  // Twenty videos with a note and a marker each overflow the page
  const seededNotes = Array.from({ length: 20 }, (_, index) => [
    { id: `n${index}`, videoId: `video${String(index).padStart(6, '0')}`, externalUrl: '', title: `Placeholder video ${index}`, channelName: 'Placeholder channel', thumbnail: '', seconds: 10, text: `Note ${index}`, createdAt: index, updatedAt: index },
    { id: `m${index}`, videoId: `video${String(index).padStart(6, '0')}`, externalUrl: '', title: `Placeholder video ${index}`, channelName: 'Placeholder channel', thumbnail: '', seconds: 20, text: '', createdAt: index, updatedAt: index },
  ]).flat()
  test.use({ seed: { settings: { enableTimestampNotes: true, timestampNotes: seededNotes, thumbnailPreference: 'hidden' } } })

  test('keeps the scroll position in range when searching, filtering, collapsing and deleting', { tag: '@scale' }, async ({ page }) => {
    await goTo(page, 'notes')
    const notesPage = page.locator('.notesPage')
    const search = notesPage.getByRole('searchbox', { name: 'Search notes' })
    const typeFilter = notesPage.locator('.notesFilters select').first()
    const groups = notesPage.locator('.noteGroup')
    await expect(groups).toHaveCount(20)

    // Focusing the search field or the filter would scroll the page back up
    // before the content shrinks, so change them without focus
    const setField = (field, value) => field.evaluate((element, wanted) => {
      element.value = wanted
      element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
    }, value)
    // Each change starts at the end of the page and leaves less to scroll
    // than the position it started from, so the position has to move
    const shrinkFromEnd = async (change) => {
      await scrollPageToEnd(page)
      const startY = await page.evaluate(() => window.scrollY)
      await change()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThan(startY)
      await expectPageScrollWithinRenderedRange(page)
    }

    // Searching expands the matches, so a search with fewer results shortens the page
    await setField(search, 'Note')
    await expect(notesPage.locator('.note')).toHaveCount(20)
    // Each word matches on its own, so only the note of video 12 has both
    await shrinkFromEnd(() => setField(search, 'Note 12'))
    await expect(groups).toHaveCount(1)

    // Filtering out the markers removes a row from every video
    await setField(search, 'Placeholder')
    await expect(notesPage.locator('.note')).toHaveCount(40)
    await shrinkFromEnd(() => setField(typeFilter, 'notes'))
    await expect(notesPage.locator('.noteMarker')).toHaveCount(0)
    await setField(typeFilter, 'all')

    // Collapsing the last video
    await setField(search, '')
    const lastToggle = groups.last().getByRole('button', { name: '2 notes' })
    await lastToggle.click()
    await shrinkFromEnd(() => lastToggle.click())
    await expect(groups.last().locator('.note')).toHaveCount(0)

    // Deleting the last note
    await lastToggle.click()
    await shrinkFromEnd(() => groups.last().locator('.note').last().getByRole('button', { name: 'Delete' }).click())
    await expect(groups.last().locator('.note')).toHaveCount(1)
  })
})
