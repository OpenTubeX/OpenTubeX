#!/usr/bin/env node

// Cleans up a `crowdin download` before the translation PR is committed.
// - Drops empty translations, which Crowdin exports as null YAML values.
// - Drops untracked locale files without any translated string.
// - Drops browser-extension locales without `language` and `direction`, which
//   the options page needs, including the `{}` files Crowdin exports for
//   languages nobody has translated yet.

import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMap, isScalar, parseDocument } from 'yaml'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const EXTENSION_LOCALES_DIR = join(ROOT, 'browser-extension/_locales')

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
}

// Only the files this download changed or added; some locales are not on Crowdin.
const LOCALE_FILES = ':(glob)static/locales/*.yaml'
const untrackedLocales = new Set(git('ls-files', '--others', '--exclude-standard', '--', LOCALE_FILES).map(path => join(ROOT, path)))
const changedLocales = new Set([...git('diff', '--name-only', '--', LOCALE_FILES).map(path => join(ROOT, path)), ...untrackedLocales])

/** Removes null and empty-string leaves, and mappings they leave empty. Returns whether anything changed. */
function removeEmptyValues(map) {
  let changed = false
  for (const pair of [...map.items]) {
    const value = pair.value
    if (isMap(value)) {
      if (removeEmptyValues(value)) {
        changed = true
        if (value.items.length === 0) map.delete(pair.key)
      }
    } else if (value == null || (isScalar(value) && (value.value == null || value.value === ''))) {
      map.delete(pair.key)
      changed = true
    }
  }
  return changed
}

for (const path of changedLocales) {
  const name = basename(path)
  const document = parseDocument(readFileSync(path, 'utf8'))
  const changed = isMap(document.contents) && removeEmptyValues(document.contents)
  const empty = !isMap(document.contents) || document.contents.items.length === 0

  if (empty && untrackedLocales.has(path)) {
    rmSync(path)
    console.log(`Removed ${name}: no translations`)
  } else if (changed) {
    writeFileSync(path, document.toString({ lineWidth: 0 }))
    console.log(`Removed empty translations from ${name}`)
  }
}

for (const entry of readdirSync(EXTENSION_LOCALES_DIR, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === 'en') continue
  const dir = join(EXTENSION_LOCALES_DIR, entry.name)
  const messages = JSON.parse(readFileSync(join(dir, 'messages.json'), 'utf8'))
  const hasLanguage = messages.language?.message?.trim()
  const hasDirection = ['ltr', 'rtl'].includes(messages.direction?.message)
  if (!hasLanguage || !hasDirection) {
    rmSync(dir, { recursive: true, force: true })
    console.log(`Removed browser-extension locale ${entry.name}: no language or direction`)
  }
}
