import activeLocales from '../static/locales/activeLocales.json'

// CLDR treats Norwegian `no` as its own language, but its written default is Bokmål.
const LANGUAGE_ALIASES = { no: 'nb' }

/**
 * The language, script and region of a locale, with likely subtags added,
 * such as `zh`, `Hant` and `HK` for `zh-HK`.
 * @param {string} localeName
 */
function localeParts(localeName) {
  try {
    const locale = new Intl.Locale(localeName)
    const language = LANGUAGE_ALIASES[locale.language] ?? locale.language
    const likely = new Intl.Locale(language, { script: locale.script, region: locale.region }).maximize()
    return { language, script: likely.script, region: likely.region, explicitRegion: locale.region }
  } catch {
    const [language, region] = localeName.toLowerCase().split('-')
    return { language: LANGUAGE_ALIASES[language] ?? language, script: undefined, region: region?.toUpperCase(), explicitRegion: region?.toUpperCase() }
  }
}

/**
 * The app locale that the "System" language setting uses for a system locale,
 * such as `de-DE` for `de`, or `null` if the language isn't available.
 * Locales in the system's script, such as Traditional Chinese for `zh-HK`, win
 * over the language alone.
 * @param {string} systemLocale such as `en_US`, `en-US` or `de`
 * @returns {string | null}
 */
export function resolveSystemLocale(systemLocale) {
  // POSIX names such as `de_DE.UTF-8` or `sr_RS@latin` carry an encoding or modifier.
  const system = localeParts(systemLocale.split(/[.@]/)[0].replaceAll('_', '-'))
  const sameLanguage = activeLocales
    .map((name) => ({ name, ...localeParts(name) }))
    .filter((locale) => locale.language === system.language)
  const sameScript = sameLanguage.filter((locale) => locale.script === system.script)
  const options = sameScript.length > 0 ? sameScript : sameLanguage

  /** @param {(typeof options)[number]} locale */
  const rank = (locale) => {
    if (locale.explicitRegion && locale.explicitRegion === system.region) return 0
    if (!locale.explicitRegion) return 1
    return 2
  }

  options.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  return options[0]?.name ?? null
}
