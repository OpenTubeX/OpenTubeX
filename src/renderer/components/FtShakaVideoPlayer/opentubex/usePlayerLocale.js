import { ref, watch } from 'vue'
import store from '../../../store/index'
import { PLAYER_LOCALE_MAPPINGS, SHAKA_CONTROL_KEYS_TO_SHORTCUTS } from '../../../helpers/player/utils'
import { localizeAndAddKeyboardShortcutToActionTitle } from '../../../helpers/utils'

/**
 * Loads Shaka's translations for the app's language and adds the keyboard shortcuts to its labels.
 * @param {import('./playerContext').PlayerContext & {
 *   syncFullscreenButtonState: () => void,
 * }} options
 */
export function usePlayerLocale({ locale, events, getUi, syncFullscreenButtonState }) {
  // shaka-player ships with some locales prebundled and already loaded
  const loadedLocales = new Set(process.env.SHAKA_LOCALES_PREBUNDLED)
  const originalShakaControlLocalizations = new Map()
  const replayLabel = ref('')
  const mobileMiniBarSeekLabel = ref('')

  /**
   * @param {string} locale
   */
  async function setLocale(locale) {
    // For most of FreeTube's locales, there is an equivalent one in shaka-player,
    // however if there isn't one we should fall back to US English.
    // At the time of writing "et", "eu", "gl", "is" don't have any translations
    const shakaLocale = PLAYER_LOCALE_MAPPINGS.get(locale) ?? 'en'

    const localization = getUi().getControls().getLocalization()

    const cachedLocales = store.state.player.cachedPlayerLocales

    if (!loadedLocales.has(shakaLocale)) {
      if (!Object.hasOwn(cachedLocales, shakaLocale)) {
        await store.dispatch('cachePlayerLocale', shakaLocale)
      }

      localization.insert(shakaLocale, new Map(Object.entries(cachedLocales[shakaLocale])))

      loadedLocales.add(shakaLocale)
    }

    localization.changeLocale([shakaLocale])
    replayLabel.value = localization.resolve('REPLAY')
    mobileMiniBarSeekLabel.value = localization.resolve('SEEK')

    // Add the keyboard shortcut to the label for the default Shaka controls
    if (!originalShakaControlLocalizations.has(shakaLocale)) {
      const controlLocalizations = new Map()
      Object.keys(SHAKA_CONTROL_KEYS_TO_SHORTCUTS).forEach((shakaControlKey) => {
        controlLocalizations.set(shakaControlKey, localization.resolve(shakaControlKey))
      })
      originalShakaControlLocalizations.set(shakaLocale, controlLocalizations)
    }

    const shakaControlKeysToShortcutLocalizations = new Map()
    Object.entries(SHAKA_CONTROL_KEYS_TO_SHORTCUTS).forEach(([shakaControlKey, getShortcut]) => {
      const originalLocalization = originalShakaControlLocalizations.get(shakaLocale).get(shakaControlKey)
      if (originalLocalization === '') {
        // e.g., A Shaka localization key in SHAKA_CONTROL_KEYS_TO_SHORTCUTS has fallen out of date and need to be updated
        console.error('Missing Shaka localization key "%s"', shakaControlKey)
        return
      }

      const localizationWithShortcut = localizeAndAddKeyboardShortcutToActionTitle(
        originalLocalization,
        getShortcut()
      )

      shakaControlKeysToShortcutLocalizations.set(shakaControlKey, localizationWithShortcut)
    })

    localization.insert(shakaLocale, shakaControlKeysToShortcutLocalizations)
    syncFullscreenButtonState()

    events.dispatchEvent(new CustomEvent('localeChanged'))
  }

  watch(locale, setLocale)
  watch(() => store.getters.getKeyboardShortcuts, () => setLocale(locale.value))

  return { replayLabel, mobileMiniBarSeekLabel, setLocale }
}

/** @typedef {ReturnType<typeof usePlayerLocale>} PlayerLocale */
