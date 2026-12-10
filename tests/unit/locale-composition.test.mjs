import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'

import { composeLocaleMessages, resolveMessagesWithFallback } from '../../src/localeComposition.js'

const require = createRequire(import.meta.url)
const ProcessLocalesPlugin = require('../../_scripts/rspack/ProcessLocalesPlugin.js')
const { rspack } = require('@rspack/core')

test('human base translations take priority over regional and base AI completions', () => {
  const regionalHuman = {
    Existing: 'regional human',
    Nested: { Regional: 'regional human' },
  }
  const baseHuman = {
    Existing: 'base human',
    Base: 'base human',
  }
  const regionalAI = {
    Existing: 'regional AI',
    Base: 'regional AI',
    Generated: 'regional AI',
  }
  const baseAI = {
    Generated: 'base AI',
    Last: 'base AI',
  }

  const result = composeLocaleMessages({
    locale: 'es-AR',
    humanMessages: new Map([
      ['es-AR', regionalHuman],
      ['es', baseHuman],
    ]),
    aiMessages: new Map([
      ['es-AR', regionalAI],
      ['es', baseAI],
    ]),
    includeAI: true,
  })

  assert.deepEqual(result, {
    Existing: 'regional human',
    Nested: { Regional: 'regional human' },
    Base: 'base human',
    Generated: 'regional AI',
    Last: 'base AI',
  })
  assert.deepEqual(regionalHuman, {
    Existing: 'regional human',
    Nested: { Regional: 'regional human' },
  })
})

test('AI locale processing emits separate assets without changing human percentages', async () => {
  const fixtureDirectory = await mkdtemp(path.join(tmpdir(), 'opentubex-locales-'))
  const humanDirectory = path.join(fixtureDirectory, 'human')
  const aiDirectory = path.join(fixtureDirectory, 'ai')
  try {
    await mkdir(humanDirectory)
    await mkdir(aiDirectory)
    await Promise.all([
      writeFile(path.join(humanDirectory, 'activeLocales.json'), '["en-US", "es"]'),
      writeFile(path.join(humanDirectory, 'en-US.yaml'), 'Locale Name: English\nOne: one\nTwo: two\n'),
      writeFile(path.join(humanDirectory, 'es.yaml'), 'Locale Name: Español\nOne: uno\n'),
      writeFile(path.join(aiDirectory, 'es.yaml'), 'Two: dos\n'),
    ])

    const humanPlugin = new ProcessLocalesPlugin({
      inputDir: humanDirectory,
      outputDir: 'static/locales',
    })
    const aiPlugin = new ProcessLocalesPlugin({
      activeLocales: humanPlugin.activeLocales,
      allowMissing: true,
      collectMetadata: false,
      inputDir: aiDirectory,
      localeSource: 'ai',
      outputDir: 'static/locales/ai',
    })

    assert.deepEqual(humanPlugin.localeTranslationPercentages, [100, 50])
    assert.deepEqual([...aiPlugin.locales.keys()], ['es'])

    const emittedAssets = new Map()
    await aiPlugin.processLocale(
      'es',
      aiPlugin.locales.get('es'),
      [],
      { watching: false, rspack },
      { emitAsset: (filename, source) => emittedAssets.set(filename, source.source()) }
    )

    assert.equal(emittedAssets.get('static/locales/ai/es.json'), '{"Two":"dos"}')
    assert.deepEqual(humanPlugin.localeTranslationPercentages, [100, 50])
  } finally {
    await rm(fixtureDirectory, { recursive: true, force: true })
  }
})

test('resolveMessagesWithFallback fills messages the locale lacks within a subtree', () => {
  const enUS = { Settings: { General: { Title: 'Title', Limit: 'Limit titles', Empty: 'Empty' } } }
  const enGB = { Settings: { General: { Title: 'Title (GB)', Empty: '' } } }

  assert.deepEqual(resolveMessagesWithFallback([enGB, enUS], 'Settings.General'), {
    Title: 'Title (GB)',
    Limit: 'Limit titles',
    Empty: 'Empty',
  })
  assert.equal(resolveMessagesWithFallback([enGB, enUS], 'Settings.General.Limit'), 'Limit titles')
  assert.equal(resolveMessagesWithFallback([enGB, enUS], 'Settings.Missing'), undefined)
  assert.deepEqual(enGB, { Settings: { General: { Title: 'Title (GB)', Empty: '' } } })
})

test('every browser-extension locale defines language and direction', async () => {
  const { readdir, readFile } = await import('node:fs/promises')
  const localesRoot = path.resolve(import.meta.dirname, '../../browser-extension/_locales')
  const entries = await readdir(localesRoot, { withFileTypes: true })
  const localeDirs = entries.filter(entry => entry.isDirectory())
  assert.ok(localeDirs.length > 0)

  for (const dir of localeDirs) {
    const messages = JSON.parse(await readFile(path.join(localesRoot, dir.name, 'messages.json'), 'utf8'))
    assert.ok(typeof messages.language?.message === 'string' && messages.language.message.trim().length > 0, `${dir.name} must define language`)
    assert.ok(messages.direction?.message === 'ltr' || messages.direction?.message === 'rtl', `${dir.name} must define direction as ltr or rtl`)
  }
})

test('en-US.yaml avoids Crowdin-incompatible YAML 1.1 boolean values and explicit keys', async () => {
  const { readFile } = await import('node:fs/promises')
  const enUsPath = path.resolve(import.meta.dirname, '../../static/locales/en-US.yaml')
  const lines = (await readFile(enUsPath, 'utf8')).split('\n')

  const unquotedYaml11Scalar = /^\s*[^:#]+:\s+(yes|no|on|off|true|false|y|n|null|~)\s*$/i
  const explicitMappingKey = /^\s*\?\s+/

  const offenders = []
  lines.forEach((line, index) => {
    if (unquotedYaml11Scalar.test(line)) {
      offenders.push(`line ${index + 1} (unquoted YAML 1.1 scalar): ${line.trim()}`)
    } else if (explicitMappingKey.test(line)) {
      offenders.push(`line ${index + 1} (explicit YAML mapping key): ${line.trim()}`)
    }
  })

  assert.deepEqual(offenders, [])
})
