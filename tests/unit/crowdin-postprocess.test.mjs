import { test } from 'node:test'
import assert from 'node:assert/strict'

import { completeExtensionLocale, isCrowdinCommit, mergeTranslations } from '../../_scripts/i18n/crowdinPostprocess.mjs'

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

test('Crowdin pull requests count as Crowdin commits however they are merged', () => {
  assert.ok(isCrowdinCommit('New Crowdin translations (#1)'))
  assert.ok(isCrowdinCommit('chore(i18n): update translations from Crowdin'))
  assert.ok(isCrowdinCommit('chore(i18n): update translations from Crowdin (#1)'))
  assert.ok(isCrowdinCommit('Merge pull request #1 from OpenTubeX/l10n_development'))
  assert.ok(!isCrowdinCommit('Merge pull request #2 from OpenTubeX/upstream-sync'))
  assert.ok(!isCrowdinCommit('fix(i18n): correct a German translation (#3)'))
})
