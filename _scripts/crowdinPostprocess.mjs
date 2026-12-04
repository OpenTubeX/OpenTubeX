#!/usr/bin/env node

// Prepares translations for and from Crowdin.
//
// `download` cleans up a `crowdin download` before the translation PR is
// committed:
// - Merges each downloaded locale file into the committed one instead of
//   taking Crowdin's export as is. Crowdin rewrites whole files in en-US key
//   order and its own quoting style, which conflicts with every upstream merge
//   of FreeTube's translations. The merge only touches the strings that
//   changed, adds new ones next to their en-US neighbors, and keeps strings
//   Crowdin doesn't have, such as ones that came from upstream.
// - Ignores empty translations, which Crowdin exports as null YAML values.
// - Drops browser-extension locales without `language` and `direction`, which
//   the options page needs, including the `{}` files Crowdin exports for
//   languages nobody has translated yet.
//
// `prepare-upload <base commit>` keeps only the translations that changed
// since that commit, such as ones from an upstream merge, so that
// `crowdin upload translations` sends Crowdin nothing else.

import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load as loadYaml } from 'js-yaml'
import { isMap, isScalar, parseDocument, stringify } from 'yaml'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LOCALES_DIR = join(ROOT, 'static/locales')
const EXTENSION_LOCALES_DIR = join(ROOT, 'browser-extension/_locales')

/** js-yaml rejects empty input, which Crowdin exports for untranslated languages. */
function readYaml(text) {
  return text.trim() === '' ? undefined : loadYaml(text)
}

function isObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

/** Drops null and empty-string leaves, and objects left empty. */
function withoutEmptyValues(value) {
  if (!isObject(value)) return value == null || value === '' ? undefined : value
  const entries = Object.entries(value)
    .map(([key, child]) => [key, withoutEmptyValues(child)])
    .filter(([, child]) => child !== undefined)
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function deepMerge(base, overlay) {
  const output = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    output[key] = isObject(value) && isObject(base[key]) ? deepMerge(base[key], value) : value
  }
  return output
}

/** Crowdin drops trailing whitespace, so it doesn't count as a change. */
function sameText(a, b) {
  const normalize = text => text.replace(/[ \t]+$/gm, '').trimEnd()
  return normalize(a) === normalize(b)
}

function serialize(value) {
  // YAML 1.1 quotes words such as Yes and Off, which js-yaml would read as booleans.
  return stringify(value, { lineWidth: 0, version: '1.1' })
}

function serializePair(key, value, indent) {
  return serialize({ [key]: value }).replace(/^(?=.)/gm, ' '.repeat(indent))
}

/** Serializes `values` with their keys in en-US order. */
function serializeInOrder(values, source) {
  const ordered = (value, sourceValue) => {
    if (!isObject(value)) return value
    const sourceKeys = isObject(sourceValue) ? Object.keys(sourceValue) : []
    const keys = [...sourceKeys.filter(key => key in value), ...Object.keys(value).filter(key => !sourceKeys.includes(key))]
    return Object.fromEntries(keys.map(key => [key, ordered(value[key], sourceValue?.[key])]))
  }
  return Object.keys(values).length > 0 ? serialize(ordered(values, source)) : ''
}

/**
 * Returns `baseText` with the strings of `overlay` merged in. Unchanged strings
 * keep their text, changed ones are rewritten in place, and new ones are
 * inserted after their closest preceding en-US sibling. Nothing is removed.
 * @param {string} baseText
 * @param {object} overlay
 * @param {object} source the parsed en-US file, for key order
 * @returns {string}
 */
export function mergeTranslations(baseText, overlay, source) {
  overlay = withoutEmptyValues(overlay) ?? {}
  const document = parseDocument(baseText)
  if (!isMap(document.contents) || document.contents.flow || document.contents.items.length === 0) {
    const base = readYaml(baseText)
    return serializeInOrder(isObject(base) ? deepMerge(base, overlay) : overlay, source) || baseText
  }

  const text = baseText
  const lineStart = offset => text.lastIndexOf('\n', offset - 1) + 1
  const lineEnd = offset => {
    if (offset > 0 && text[offset - 1] === '\n') return offset
    const index = text.indexOf('\n', offset)
    return index === -1 ? text.length : index + 1
  }
  const contentEnd = pair => {
    const value = pair.value
    if (isMap(value) && !value.flow && value.items.length > 0) return contentEnd(value.items.at(-1))
    return value?.range ? value.range[1] : pair.key.range[1]
  }

  /** @type {{ start: number, end: number, text: string }[]} */
  const edits = []
  const insert = (offset, pairText) => {
    if (offset === text.length && !text.endsWith('\n')) pairText = `\n${pairText}`
    edits.push({ start: offset, end: offset, text: pairText })
  }

  const visit = (map, values, sourceMap, indent) => {
    const pairs = new Map(map.items.map(pair => [String(pair.key?.value), pair]))
    const sourceKeys = isObject(sourceMap) ? Object.keys(sourceMap) : []
    const order = [...sourceKeys, ...Object.keys(values).filter(key => !sourceKeys.includes(key))]

    for (const [key, value] of Object.entries(values)) {
      const pair = pairs.get(key)

      if (pair == null) {
        // A new key goes after the closest preceding key in en-US order, or
        // before the closest following one.
        const index = order.indexOf(key)
        const previous = order.slice(0, index).findLast(other => pairs.has(other))
        const next = order.slice(index + 1).find(other => pairs.has(other))
        let offset
        if (previous != null) offset = lineEnd(contentEnd(pairs.get(previous)))
        else if (next != null) offset = lineStart(pairs.get(next).key.range[0])
        else offset = lineEnd(contentEnd(map.items.at(-1)))
        insert(offset, serializePair(key, value, indent))
        continue
      }

      const old = pair.value
      if (isObject(value) && isMap(old) && !old.flow && old.items.length > 0) {
        const firstKey = old.items[0].key.range[0]
        visit(old, value, sourceMap?.[key], firstKey - lineStart(firstKey))
      } else if (!(isScalar(old) && typeof old.value === 'string' && typeof value === 'string' && sameText(old.value, value))) {
        const oldValue = old?.toJSON?.()
        const merged = isObject(value) && isObject(oldValue) ? deepMerge(oldValue, value) : value
        edits.push({
          start: lineStart(pair.key.range[0]),
          end: lineEnd(contentEnd(pair)),
          text: serializePair(key, merged, indent)
        })
      }
    }
  }
  visit(document.contents, overlay, source, 0)

  // Apply from the end. An insertion at the start of a replaced pair belongs
  // before it, so the replacement goes first, and insertions at the same
  // offset go in reverse so that they end up in en-US order.
  const ordered = edits
    .map((edit, index) => ({ ...edit, index }))
    .sort((a, b) => b.start - a.start || b.end - a.end || b.index - a.index)
  let output = text
  for (const edit of ordered) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end)
  }
  return output
}

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
}

const LOCALE_FILES = ':(glob)static/locales/*.yaml'
const EXTENSION_FILES = ':(glob)browser-extension/_locales/*/messages.json'
const SOURCE_FILES = new Set(['static/locales/en-US.yaml', 'browser-extension/_locales/en/messages.json'])

function lines(text) {
  return text.split('\n').filter(Boolean)
}

/** Merges a `crowdin download` into the committed files. */
function download() {
  const source = loadYaml(readFileSync(join(LOCALES_DIR, 'en-US.yaml'), 'utf8'))
  const changed = lines(git('diff', '--name-only', '--', LOCALE_FILES))
  const untracked = lines(git('ls-files', '--others', '--exclude-standard', '--', LOCALE_FILES))

  for (const path of [...changed, ...untracked]) {
    const downloaded = readYaml(readFileSync(join(ROOT, path), 'utf8')) ?? {}
    const base = untracked.includes(path) ? '' : git('show', `HEAD:${path}`)
    const output = mergeTranslations(base, downloaded, source)

    if (output === '') {
      rmSync(join(ROOT, path))
      console.log(`Removed ${path}: no translations`)
    } else {
      writeFileSync(join(ROOT, path), output)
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
      console.log(`Removed ${relative(ROOT, dir)}: no language or direction`)
    }
  }
}

/** Returns the entries of `after` that are new or differ from `before`, nested like `after`. */
function changedEntries(before, after, leaf) {
  const output = {}
  for (const [key, value] of Object.entries(after ?? {})) {
    if (leaf(value)) {
      if (JSON.stringify(value) !== JSON.stringify(before?.[key]) && !(value == null || value === '')) output[key] = value
    } else if (isObject(value)) {
      const child = changedEntries(isObject(before?.[key]) ? before[key] : {}, value, leaf)
      if (Object.keys(child).length > 0) output[key] = child
    }
  }
  return output
}

/**
 * Prepares the working tree for `crowdin upload translations`: every
 * translation file that changed since `base` is reduced to its changed
 * strings, and the others are deleted. Uploading whole files would replace
 * translations that translators changed on Crowdin since the last download.
 * Prints how many files are left to upload.
 */
function prepareUpload(base) {
  const changed = new Set(lines(git('diff', '--name-only', base, 'HEAD', '--', LOCALE_FILES, EXTENSION_FILES)))
  let count = 0

  for (const path of lines(git('ls-files', '--', LOCALE_FILES, EXTENSION_FILES))) {
    if (SOURCE_FILES.has(path)) continue
    const fullPath = join(ROOT, path)
    const isExtension = path.endsWith('.json')
    let entries = {}

    if (changed.has(path)) {
      const read = text => isExtension ? JSON.parse(text) : readYaml(text)
      let before = {}
      try {
        before = read(git('show', `${base}:${path}`)) ?? {}
      } catch {
        // The file is new.
      }
      const after = read(readFileSync(fullPath, 'utf8')) ?? {}
      entries = isExtension
        ? changedEntries(before, after, value => isObject(value) && 'message' in value)
        : changedEntries(before, after, value => !isObject(value))
    }

    if (Object.keys(entries).length === 0) {
      rmSync(fullPath)
    } else {
      writeFileSync(fullPath, isExtension ? JSON.stringify(entries, null, 2) : serialize(entries))
      console.error(`Uploading ${path}`)
      count++
    }
  }
  console.log(count)
}

function main() {
  const [command, base] = process.argv.slice(2)
  if (command === 'download') {
    download()
  } else if (command === 'prepare-upload' && base) {
    prepareUpload(base)
  } else {
    console.error('Usage:\n  node _scripts/crowdinPostprocess.mjs download\n  node _scripts/crowdinPostprocess.mjs prepare-upload <base commit>')
    process.exitCode = 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
