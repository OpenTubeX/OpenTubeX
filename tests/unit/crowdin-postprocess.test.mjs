import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mergeTranslations } from '../../_scripts/crowdinPostprocess.mjs'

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
