import { test, expect, goTo } from '../../helpers/app.mjs'

// Search keeps its own map of where each setting is. When a setting moves to
// another tab or subpage without it, search can still find the control on a
// sibling tab, but names the wrong place, or finds nothing.

/**
 * Opens every search result, and tells for each why it doesn't open a
 * highlighted setting where its location says, or null. Drives the search
 * field in the page, which is many times faster than a locator round trip per
 * step for the hundreds of results.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ label: string, location: string, failure: string | null }[]>}
 */
function checkSearchResults(page) {
  return page.evaluate(async () => {
    const SEPARATOR = ' › '
    /**
     * @template T
     * @param {() => T} read
     * @returns {Promise<T | null>} the first truthy value, or null after the timeout
     */
    function waitFor(read, timeout = 3000) {
      return new Promise((resolve) => {
        // Checks again after each change to the page, which is sooner than the next frame.
        const observer = new MutationObserver(check)
        const timer = setTimeout(() => finish(null), timeout)
        function finish(value) {
          observer.disconnect()
          clearTimeout(timer)
          resolve(value)
        }
        function check() {
          const value = read()
          if (value) finish(value)
        }
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
        check()
      })
    }
    const isShown = element => element.getClientRects().length > 0
    const resultButtons = () => [...document.querySelectorAll('.settingsSearchResultButton')]
    const describe = button => ({
      label: button.querySelector('.settingsSearchResultLabel').textContent,
      location: button.querySelector('.settingsSearchResultLocation')?.textContent ?? ''
    })

    async function search(query) {
      const input = await waitFor(() => document.querySelector('.settingsSearch input'))
      if (!input) throw new Error(`No search field to search for ${query}`)
      input.value = query
      // FtInput reads the field on input, like when typing.
      input.dispatchEvent(new Event('input', { bubbles: true }))
      // Vue renders the results in a microtask, before this task.
      await new Promise(resolve => setTimeout(resolve))
    }

    const categoryTitles = [...document.querySelectorAll('.settingsMenu [data-section] .titleText')]
      .map(title => title.textContent.trim())

    // Every label has a word that starts with some letter.
    /** @type {Map<string, { label: string, location: string }>} */
    const found = new Map()
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      await search(letter)
      // Results load in pages as the list scrolls.
      for (let more; (more = document.querySelector('.settingsSearchMore'));) {
        const count = resultButtons().length
        more.scrollIntoView()
        if (!await waitFor(() => resultButtons().length > count)) throw new Error(`More results for ${letter} didn't load`)
      }
      for (const result of resultButtons().map(describe)) found.set(`${result.label}\n${result.location}`, result)
    }

    /** Why the open result isn't where its location says, or null */
    function placementFailure({ label, location }) {
      const [category, ...places] = location.split(SEPARATOR)
      // A category's own result shows its description instead of a location.
      if (!categoryTitles.includes(category)) return null
      // Categories without tabs only show where they are in the menu.
      const openCategory = document.querySelector('.settingsMenu .title.active .titleText')?.textContent.trim()
      if (openCategory !== category) return `opens ${openCategory ?? 'no category'}`
      const shown = []
      const selectedTab = document.querySelector('.settingsWindow [data-settings-tab][aria-selected="true"]')
      if (selectedTab) shown.push(selectedTab.textContent.trim())
      // An open subpage's parents link back to them.
      if (document.querySelector('.settingsBreadcrumbParent')) {
        shown.push([...document.querySelectorAll('.settingsBreadcrumbLabel')].at(-1).textContent.trim())
      }
      // The location leaves out the label and the category's names that
      // repeat it, like a tab named after either.
      const expected = places.filter(place => place !== label)
      const actual = shown.filter(place => place !== label && place !== category)
      return actual.join(SEPARATOR) === expected.join(SEPARATOR) ? null : `opens ${actual.join(SEPARATOR) || 'no tab'}`
    }

    const results = []
    for (const result of found.values()) {
      await search(result.label)
      const button = resultButtons().find(candidate => {
        const { label, location } = describe(candidate)
        return label === result.label && location === result.location
      })
      if (!button) {
        results.push({ ...result, failure: 'is missing when searched for by its label' })
        continue
      }
      // A highlight left from an earlier result would pass for this one's.
      document.querySelectorAll('.settingsSearchTarget').forEach(element => element.classList.remove('settingsSearchTarget'))
      button.click()
      const target = await waitFor(() => [...document.querySelectorAll('.settingsSearchTarget')].find(isShown))
      results.push({ ...result, failure: target ? placementFailure(result) : 'opens no highlighted setting' })
      // Results inside a subpage replace the search field until it closes.
      document.querySelector('.settingsBreadcrumbParent')?.click()
    }
    return results
  })
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function expectEveryResultInPlace(page) {
  await goTo(page, 'settings')
  const results = await checkSearchResults(page)
  if (process.env.SETTINGS_SEARCH_PLACEMENT_DEBUG) {
    for (const { label, location, failure } of results) console.log(label, '|', location, '|', failure)
  }
  expect(results.length).toBeGreaterThan(100)
  expect(results.filter(({ failure }) => failure !== null).map(({ label, location, failure }) => `${label} (${location}): ${failure}`)).toEqual([])
}

test.describe('settings search placement', () => {
  test.setTimeout(3 * 60_000)

  test.describe('with default settings', () => {
    test.use({ seed: { settings: { currentLocale: 'en-US', reducedMotion: 'reduce' } } })

    test('opens every result where it says the setting is', async ({ page }) => {
      await expectEveryResultInPlace(page)
    })
  })

  // Turns on the settings that show other settings, so search checks those
  // too. Tab unloading and downloads are on by default.
  test.describe('with the settings that show other settings turned on', () => {
    test.use({
      seed: {
        settings: {
          currentLocale: 'en-US',
          reducedMotion: 'reduce',
          avoidTranslation: 'entire_app',
          dailyWatchTimeLimit: 60,
          enableRssFeeds: true,
          enableScreenshot: true,
          enableThumbnailSaving: true,
          enableTimestampNotes: true,
          enableVideoMetadataCache: true,
          externalPlayer: 'mpv',
          onlyShowLatestFromChannel: true,
          preferredVideoCodec: 'vp9',
          rememberVolume: false,
          rewindOnResume: 5,
          saveChannelData: true,
          screenshotMode: 'default_folder',
          showSkipSilenceButton: true,
          sponsorBlockEnableSubmission: true,
          trackRemovedVideos: true,
          useAiSlopList: true,
          useQuickPlaybackSpeedBar: true,
          useReturnYouTubeDislikes: true,
          useSponsorBlock: true,
          useVoiceOverTranslation: true,
          ytDlpPlaybackAuthMode: 'browser',
        }
      }
    })

    test('opens every result where it says the setting is', async ({ page }) => {
      await expectEveryResultInPlace(page)
    })
  })
})
