import { test } from 'node:test'
import assert from 'node:assert/strict'

import { completeExtensionLocale, mergeTranslations } from '../../_scripts/crowdinPostprocess.mjs'

const source = {
  File: 'File',
  Quit: 'Quit',
  Cut: 'Cut',
  Copy: 'Copy',
  Paste: 'Paste',
  Settings: { Title: 'Settings', Enabled: 'Enabled', Off: 'Off', Help: 'Line one\nLine two\n' },
  Close: 'Close'
}

test('Crowdin translations merge into the committed layout', () => {
  const base = [
    '# Menu',
    "File: 'Datei'",
    'Paste: Einfügen # Edit menu',
    'Settings:',
    "  Title: 'Einstellungen'",
    '  Help: |',
    '    Zeile eins ',
    '    Zeile zwei',
    '',
    'Orphan: Kept from upstream',
    ''
  ].join('\n')
  const downloaded = {
    File: 'Datei',
    Quit: 'Beenden',
    Cut: 'Ausschneiden',
    Copy: 'Kopieren',
    Paste: 'Einfügen',
    Settings: { Title: 'Einstellungen ändern', Enabled: null, Off: 'Off', Help: 'Zeile eins\nZeile zwei' },
    Close: ''
  }

  assert.equal(mergeTranslations(base, downloaded, source), [
    '# Menu',
    "File: 'Datei'",
    'Quit: Beenden',
    'Cut: Ausschneiden',
    'Copy: Kopieren',
    'Paste: Einfügen # Edit menu',
    'Settings:',
    '  Title: Einstellungen ändern',
    '  "Off": "Off"',
    '  Help: |',
    '    Zeile eins ',
    '    Zeile zwei',
    '',
    'Orphan: Kept from upstream',
    ''
  ].join('\n'))
})

test('Crowdin translations for an untranslated language leave no file', () => {
  assert.equal(mergeTranslations('', {}, source), '')
  assert.equal(mergeTranslations('{}\n', { Quit: null }, source), '{}\n')
  assert.equal(mergeTranslations('', { Close: 'Fermer', File: 'Fichier' }, source), 'File: Fichier\nClose: Fermer\n')
})

test('new nested and top-level keys at the same position keep their parents', () => {
  const output = mergeTranslations(
    'Group:\n  Old: ancien\nTail: fin\n',
    { New: 'nouveau', Tail: 'fin', Group: { Old: 'ancien', Added: 'ajout' } },
    { New: 'New', Tail: 'Tail', Group: { Old: 'Old', Added: 'Added' } }
  )
  assert.equal(output, 'Group:\n  Old: ancien\n  Added: ajout\nNew: nouveau\nTail: fin\n')
})

test('new keys follow en-US order whatever the order of the download', () => {
  const output = mergeTranslations('Old: ancien\n', { B: 'b', A: 'a' }, { Old: 'Old', A: 'A', B: 'B' })
  assert.equal(output, 'Old: ancien\nA: a\nB: b\n')
})

test('browser-extension locales get their language and direction from the folder name', () => {
  const extensionSource = {
    language: { message: 'en', description: 'Language' },
    direction: { message: 'ltr', description: 'Direction' },
    extensionName: { message: 'Name' },
    optionsIntro: { message: 'Intro' }
  }

  assert.deepEqual(completeExtensionLocale('ur', { optionsIntro: { message: 'تعارف' } }, extensionSource), {
    language: { message: 'ur', description: 'Language' },
    direction: { message: 'rtl', description: 'Direction' },
    optionsIntro: { message: 'تعارف' }
  })
  assert.deepEqual(completeExtensionLocale('pt_BR', { language: { message: 'Português' }, extensionName: { message: 'Nome' } }, extensionSource), {
    language: { message: 'pt-BR', description: 'Language' },
    direction: { message: 'ltr', description: 'Direction' },
    extensionName: { message: 'Nome' }
  })
  assert.equal(completeExtensionLocale('fr', {}, extensionSource), null)
  assert.equal(completeExtensionLocale('fr', { language: { message: 'fr' }, direction: { message: 'ltr' } }, extensionSource), null)
})
