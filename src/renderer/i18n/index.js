import { createI18n } from 'vue-i18n'
import { ref } from 'vue'
import { createStaticDataURL } from '../helpers/utils'
import { createPluralRules, expandMultipleOnlyPluralMessages } from './plurals'
import { composeLocaleMessages, resolveMessagesWithFallback } from '../../localeComposition'
// List of locales approved for use
import activeLocales from '../../../static/locales/activeLocales.json'
import { readStored, writeStored } from '../helpers/deviceStorage'
import { isRecord } from '../../sharedUtils'

export const localeTranslationPercentages = ref(process.env.LOCALE_TRANSLATION_PERCENTAGES)

const aiLocales = new Set(process.env.AI_LOCALES ?? [])
const humanMessages = new Map()
const aiMessages = new Map()
const catalogs = {
  human: { messages: humanMessages, requests: new Map() },
  ai: { messages: aiMessages, requests: new Map() }
}
const requestedLocales = new Set()
let aiTranslationCompletionsEnabled = false
let compositionRevision = 0

const i18n = createI18n({
  locale: 'en-US',
  legacy: false,
  fallbackLocale: {
    // https://vue-i18n.intlify.dev/guide/essentials/fallback.html

    // es-AR -> es -> en-US
    'es-AR': ['es'],
    // es-MX -> es -> en-US
    'es-MX': ['es'],
    // pt-BR -> pt -> en-US
    'pt-BR': ['pt'],
    // pt-PT -> pt -> en-US
    'pt-PT': ['pt'],
    // any -> en-US
    default: ['en-US'],
  },
  pluralRules: createPluralRules(activeLocales)
})

/**
 * Restores the keys that _scripts/rspack/PackLocalesPlugin.js left out.
 * @param {any[]} values
 * @param {Record<string, any>} source the en-US messages at the same path
 */
function unpackMessages(values, source) {
  return Object.fromEntries(Object.entries(source).flatMap(([key, sourceValue], index) => {
    const value = values[index]
    if (!value) return []
    return [[key, isRecord(sourceValue) ? unpackMessages(value, sourceValue) : value]]
  }))
}

/**
 * @param {string} locale
 * @param {'human' | 'ai'} source
 */
async function fetchLocaleMessages(locale, source) {
  const directory = source === 'ai' ? 'locales/ai' : 'locales'
  const extension = process.env.IS_ELECTRON && process.env.NODE_ENV !== 'development'
    ? 'json.br'
    : 'json'
  const url = createStaticDataURL(`/static/${directory}/${locale}.${extension}`)
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Unable to load ${source} locale "${locale}": ${response.status}`)
  }

  const messages = await response.json()
  if (!process.env.IS_NATIVE_CORE || locale === 'en-US') return messages
  await loadMessages('en-US', 'human')
  return unpackMessages(messages, humanMessages.get('en-US'))
}

/**
 * Loads the messages of a locale once.
 * @param {string} locale
 * @param {'human' | 'ai'} source
 */
async function loadMessages(locale, source) {
  const { messages, requests } = catalogs[source]
  if (messages.has(locale)) return
  if (!requests.has(locale)) {
    requests.set(locale, fetchLocaleMessages(locale, source)
      // A hot reload can set newer messages meanwhile
      .then(loaded => { if (!messages.has(locale)) messages.set(locale, loaded) })
      .finally(() => requests.delete(locale)))
  }
  await requests.get(locale)
}

/** @param {string} locale */
function getBaseLocale(locale) {
  const baseLocale = locale.split('-')[0]
  return baseLocale !== locale && activeLocales.includes(baseLocale) ? baseLocale : null
}

/** @param {string} locale */
async function recomposeLocale(locale) {
  while (true) {
    const revision = compositionRevision
    const includeAI = aiTranslationCompletionsEnabled
    const baseLocale = getBaseLocale(locale)
    const localesToLoad = baseLocale ? [locale, baseLocale] : [locale]

    await Promise.all(localesToLoad.map(locale => loadMessages(locale, 'human')))
    if (includeAI) {
      await Promise.all(localesToLoad.filter(locale => aiLocales.has(locale))
        .map(locale => loadMessages(locale, 'ai').catch(console.error)))
    }

    if (revision !== compositionRevision) continue

    const messages = composeLocaleMessages({
      locale,
      humanMessages,
      aiMessages,
      includeAI,
    })
    i18n.global.setLocaleMessage(locale, expandMultipleOnlyPluralMessages(locale, messages))
    return
  }
}

/**
 * Apply the persisted AI-completion preference to every catalog used by the
 * current renderer. A revision check prevents a slower, older request from
 * winning when the setting is toggled quickly.
 *
 * @param {boolean} enabled
 */
export async function setAITranslationCompletionsEnabled(enabled) {
  const next = enabled === true
  if (next === aiTranslationCompletionsEnabled) return
  aiTranslationCompletionsEnabled = next
  compositionRevision += 1
  await Promise.all([...requestedLocales].map(recomposeLocale))
}

const STARTUP_LOCALE_KEY = 'opentubex-startup-locale'

/**
 * Starts loading the English fallback and the locale of the last launch, so
 * they arrive while the settings that name the locale are still being read.
 */
export function preloadStartupLocales() {
  const locale = readStored(STARTUP_LOCALE_KEY)
  const locales = new Set(['en-US'])
  if (activeLocales.includes(locale)) {
    locales.add(locale)
    const baseLocale = getBaseLocale(locale)
    if (baseLocale) locales.add(baseLocale)
  }

  for (const locale of locales) {
    // `loadLocale` reports a failed request when it waits for the same one.
    loadMessages(locale, 'human').catch(() => {})
  }
}

/** @param {string} locale */
export function rememberStartupLocale(locale) {
  writeStored(STARTUP_LOCALE_KEY, locale)
}

export async function loadLocale(locale) {
  if (!activeLocales.includes(locale)) {
    console.error(`Unable to load unknown locale: "${locale}"`)
    return
  }

  requestedLocales.add(locale)
  await recomposeLocale(locale)
}

/**
 * Like `tm`, but with the en-US fallback that `t` applies to each message, so
 * lists built from a message subtree match the labels the app renders.
 *
 * @param {string} key
 */
export function tmWithFallback(key) {
  const { locale, getLocaleMessage } = i18n.global
  return resolveMessagesWithFallback([getLocaleMessage(locale.value), getLocaleMessage('en-US')], key)
}

// Set by _scripts/rspack/ProcessLocalesPlugin.js
if (process.env.HOT_RELOAD_LOCALES) {
  const websocket = new WebSocket(`ws://${window.location.host}/ws`)

  websocket.onmessage = (event) => {
    const message = JSON.parse(event.data)

    if (message.type === 'freetube-locale-update') {
      const source = message.data.source ?? 'human'
      if (source === 'human' && message.data.translationPercentages) {
        localeTranslationPercentages.value = message.data.translationPercentages
      }

      for (const [locale, data] of message.data.locales) {
        catalogs[source].messages.set(locale, JSON.parse(data))
      }

      compositionRevision += 1
      Promise.all([...requestedLocales].map(recomposeLocale)).catch(console.error)
    }
  }
}

export default i18n
