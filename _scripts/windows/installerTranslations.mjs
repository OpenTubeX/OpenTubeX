import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { load } from 'js-yaml'

/** The names of the NSIS strings, by their keys in the locales */
const labels = {
  'Create Desktop Shortcut': 'opentubexCreateDesktopShortcut',
  'Play File': 'opentubexPlayFile',
  'Queue File': 'opentubexQueueFile'
}

// electron-builder's bundled NSIS languages, mapped to the application's locales.
const installerLocales = {
  ENGLISH: 'en-US',
  GERMAN: 'de-DE',
  FRENCH: 'fr-FR',
  SPANISHINTERNATIONAL: 'es',
  SIMPCHINESE: 'zh-CN',
  TRADCHINESE: 'zh-TW',
  JAPANESE: 'ja',
  KOREAN: 'ko',
  ITALIAN: 'it',
  DUTCH: 'nl',
  DANISH: 'da',
  SWEDISH: 'sv',
  NORWEGIAN: 'nb-NO',
  FINNISH: 'fi',
  RUSSIAN: 'ru',
  PORTUGUESE: 'pt-PT',
  PORTUGUESEBR: 'pt-BR',
  POLISH: 'pl',
  UKRAINIAN: 'uk',
  CZECH: 'cs',
  SLOVAK: 'sk',
  HUNGARIAN: 'hu',
  ARABIC: 'ar',
  TURKISH: 'tr',
  THAI: 'en-US',
  VIETNAMESE: 'vi'
}

export function escapeNsisString(value) {
  return value.replaceAll('$', () => '$$').replaceAll('"', '$\\"').replaceAll('\r', '').replaceAll('\n', '$\\r$\\n')
}

export async function getInstallerTranslations(localesDirectory) {
  const lines = await Promise.all(Object.entries(installerLocales).map(async ([language, locale]) => {
    const [human, ai] = await Promise.all([localesDirectory, join(localesDirectory, 'ai')]
      .map(async directory => load(await readFile(join(directory, `${locale}.yaml`), 'utf8').catch(() => '{}'))?.Installer))
    return Object.entries(labels).map(([key, name]) => {
      const label = human?.[key] || ai?.[key]
      if (!label) throw new Error(`Missing installer translation of "${key}" for ${locale}`)
      // eslint-disable-next-line no-template-curly-in-string -- NSIS fills it in
      const text = escapeNsisString(label).replace('{appName}', () => '${PRODUCT_NAME}')
      return `LangString ${name} \${LANG_${language}} "${text}"`
    }).join('\n')
  }))
  return '# -*- coding: utf-8 -*-\n' + lines.join('\n') + '\n'
}

/** @param {import('electron-builder').AfterPackContext} context */
export async function prepareWindowsInstallerTranslations(context) {
  if (context.electronPlatformName !== 'win32') return
  const translations = await getInstallerTranslations(join(context.packager.projectDir, 'static/locales'))
  const directory = context.packager.info.buildResourcesDir
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'installer-translations.nsh'), translations)
}
