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
// - Keeps the committed `Locale Name`, the language's own name for the language
//   picker, because translators tend to translate "English (US)" instead.
// - Ignores empty translations, which Crowdin exports as null YAML values.
// - Sets `language` and `direction` in each browser-extension locale, which the
//   options page needs, from the locale's folder name, so that translators
//   don't have to. Drops the locales nobody has translated a string of yet,
//   such as the `{}` files Crowdin exports for them.
//
// `summary` prints the Markdown body of the translation PR: the strings that
// the download added or updated per language, and how much of each language
// is translated.
//
// `prepare-upload <base commit>` keeps only the translations that commits
// since that commit changed, such as ones from an upstream merge, so that
// `crowdin upload translations` sends Crowdin nothing else.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { load as loadYaml } from 'js-yaml'
import { isMap, isScalar, parseDocument, stringify } from 'yaml'

const ROOT = resolve(import.meta.dirname, '../..')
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

  /** @type {{ start: number, end: number, text: string, depth: number }[]} */
  const edits = []
  const insert = (offset, pairText, depth) => {
    if (offset === text.length && !text.endsWith('\n')) pairText = `\n${pairText}`
    edits.push({ start: offset, end: offset, text: pairText, depth })
  }

  const visit = (map, values, sourceMap, indent, depth) => {
    const pairs = new Map(map.items.map(pair => [String(pair.key?.value), pair]))
    const sourceKeys = isObject(sourceMap) ? Object.keys(sourceMap) : []
    const order = [...sourceKeys, ...Object.keys(values).filter(key => !sourceKeys.includes(key))]

    // In en-US order, so that new siblings at the same position keep it.
    const keys = Object.keys(values).sort((a, b) => order.indexOf(a) - order.indexOf(b))
    for (const key of keys) {
      const value = values[key]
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
        insert(offset, serializePair(key, value, indent), depth)
        continue
      }

      const old = pair.value
      if (isObject(value) && isMap(old) && !old.flow && old.items.length > 0) {
        const firstKey = old.items[0].key.range[0]
        visit(old, value, sourceMap?.[key], firstKey - lineStart(firstKey), depth + 1)
      } else if (!(isScalar(old) && typeof old.value === 'string' && typeof value === 'string' && sameText(old.value, value))) {
        const oldValue = old?.toJSON?.()
        const merged = isObject(value) && isObject(oldValue) ? deepMerge(oldValue, value) : value
        edits.push({
          start: lineStart(pair.key.range[0]),
          end: lineEnd(contentEnd(pair)),
          text: serializePair(key, merged, indent),
          depth
        })
      }
    }
  }
  visit(document.contents, overlay, source, 0, 0)

  // Apply from the end, so an edit applied later at the same offset ends up
  // before the earlier ones. An insertion at the start of a replaced pair
  // belongs before it, so the replacement goes first. Insertions at the same
  // offset must end up with nested keys first, inside their parent, and
  // siblings in en-US order.
  const ordered = edits
    .map((edit, index) => ({ ...edit, index }))
    .sort((a, b) => b.start - a.start || b.end - a.end || a.depth - b.depth || b.index - a.index)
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
    if (readYaml(base)?.['Locale Name']) delete downloaded['Locale Name']
    const output = mergeTranslations(base, downloaded, source)

    if (output === '') {
      rmSync(join(ROOT, path))
      console.log(`Removed ${path}: no translations`)
    } else {
      writeFileSync(join(ROOT, path), output)
    }
  }

  const extensionSource = JSON.parse(readFileSync(join(EXTENSION_LOCALES_DIR, 'en/messages.json'), 'utf8'))
  for (const entry of readdirSync(EXTENSION_LOCALES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'en') continue
    const dir = join(EXTENSION_LOCALES_DIR, entry.name)
    const path = join(dir, 'messages.json')
    const text = readFileSync(path, 'utf8')
    const messages = completeExtensionLocale(entry.name, JSON.parse(text), extensionSource)
    if (!messages) {
      rmSync(dir, { recursive: true, force: true })
      console.log(`Removed ${relative(ROOT, dir)}: no translations`)
      continue
    }
    const output = `${JSON.stringify(messages, null, 2)}\n`
    if (output !== text) writeFileSync(path, output)
  }
}

const EXTENSION_META_KEYS = ['language', 'direction']

/**
 * Returns a browser-extension locale's messages with `language` and
 * `direction` derived from its folder name (`pt_BR`), or null when none of
 * its other messages is translated.
 */
export function completeExtensionLocale(folder, messages, source) {
  const translated = Object.entries(messages)
    .filter(([key, value]) => !EXTENSION_META_KEYS.includes(key) && value?.message?.trim())
  if (translated.length === 0) return null

  const locale = new Intl.Locale(folder.replaceAll('_', '-'))
  const { direction } = locale.getTextInfo()
  return {
    language: { ...source.language, message: locale.toString() },
    direction: { ...source.direction, message: direction },
    ...Object.fromEntries(translated)
  }
}

// Commits that land the pull requests the Crowdin workflow opens bring
// Crowdin's own translations, which must not go back. A squash commit starts
// with the pull request's title or, like a rebased one, the workflow's commit
// message, and a merge commit names the workflow's branch.
const CROWDIN_PR_TITLE = 'New Crowdin translations'
const CROWDIN_COMMIT_MESSAGE = 'chore(i18n): update translations from Crowdin'
const CROWDIN_MERGE_SUBJECT = /^Merge pull request #\d+ from [^/\s]+\/l10n_development$/

/** Whether a commit with this subject landed a Crowdin workflow pull request. */
export function isCrowdinCommit(subject) {
  return subject.startsWith(CROWDIN_PR_TITLE) || subject.startsWith(CROWDIN_COMMIT_MESSAGE) || CROWDIN_MERGE_SUBJECT.test(subject)
}

/** Calls `onChange` with the key path of every translated string in `after` that is new or differs from `before`. */
function forEachChange(before, after, isLeaf, onChange, path = []) {
  for (const [key, value] of Object.entries(after ?? {})) {
    if (isLeaf(value)) {
      if (!(value == null || value === '') && JSON.stringify(value) !== JSON.stringify(before?.[key])) onChange([...path, key])
    } else if (isObject(value)) {
      forEachChange(isObject(before?.[key]) ? before[key] : {}, value, isLeaf, onChange, [...path, key])
    }
  }
}

/**
 * Prepares the working tree for `crowdin upload translations`. Every
 * translation file is reduced to the strings that commits since `base`
 * changed, except for strings last changed by a Crowdin pull request, and
 * files without such strings are deleted. Uploading anything else would
 * outrank translations that translators changed on Crowdin since the last
 * download. Prints how many files are left to upload.
 */
function prepareUpload(base) {
  /** @type {Map<string, Map<string, string[]>>} */
  const changes = new Map()

  for (const commit of lines(git('rev-list', '--first-parent', '--reverse', `${base}..HEAD`))) {
    const fromCrowdin = isCrowdinCommit(git('log', '-1', '--format=%s', commit).trim())
    for (const path of lines(git('diff', '--name-only', `${commit}^1`, commit, '--', LOCALE_FILES, EXTENSION_FILES))) {
      if (SOURCE_FILES.has(path)) continue
      const isExtension = path.endsWith('.json')
      const read = revision => {
        try {
          const text = git('show', `${revision}:${path}`)
          return (isExtension ? JSON.parse(text) : readYaml(text)) ?? {}
        } catch {
          return {}
        }
      }
      const isLeaf = isExtension ? value => isObject(value) && 'message' in value : value => !isObject(value)
      const fileChanges = changes.get(path) ?? new Map()
      changes.set(path, fileChanges)
      forEachChange(read(`${commit}^1`), read(commit), isLeaf, keyPath => {
        const id = JSON.stringify(keyPath)
        if (fromCrowdin) fileChanges.delete(id)
        else fileChanges.set(id, keyPath)
      })
    }
  }

  let count = 0
  for (const path of lines(git('ls-files', '--', LOCALE_FILES, EXTENSION_FILES))) {
    if (SOURCE_FILES.has(path)) continue
    const fullPath = join(ROOT, path)
    const isExtension = path.endsWith('.json')
    const keyPaths = [...(changes.get(path)?.values() ?? [])]
    if (keyPaths.length === 0) {
      rmSync(fullPath)
      continue
    }

    const text = readFileSync(fullPath, 'utf8')
    const current = (isExtension ? JSON.parse(text) : readYaml(text)) ?? {}
    const entries = {}
    for (const keyPath of keyPaths) {
      const value = keyPath.reduce((object, key) => object?.[key], current)
      if (value == null || value === '') continue
      let target = entries
      for (const key of keyPath.slice(0, -1)) target = target[key] ??= {}
      target[keyPath.at(-1)] = value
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

/** Counts the strings of `source` that `values` translates, and all strings of `source`. */
function coverage(values, source, isLeaf, isTranslated) {
  let translated = 0
  let total = 0
  for (const [key, value] of Object.entries(source)) {
    if (isLeaf(value)) {
      total++
      if (isTranslated(values?.[key])) translated++
    } else if (isObject(value)) {
      const child = coverage(isObject(values?.[key]) ? values[key] : {}, value, isLeaf, isTranslated)
      translated += child.translated
      total += child.total
    }
  }
  return { translated, total }
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' })

function languageName(code) {
  try {
    return languageNames.of(code.replaceAll('_', '-'))
  } catch {
    return code
  }
}

/** Rounds down, so that an incomplete language never shows 100%. */
function formatPercent({ translated, total }) {
  return `${(Math.floor((translated / total) * 1000) / 10).toFixed(1)}%`
}

/**
 * Describes the strings that each locale file's new version adds or updates.
 * @param {{ code: string, before: object, after: object }[]} files
 * @param {object} source the parsed source file
 * @param {boolean} isExtension whether the files are browser-extension locales
 * @returns {{ row: string, strings: number }[]} Markdown table rows, by language name
 */
function summarizeLocales(files, source, isExtension) {
  // Only the messages of extension locales are translations; their
  // descriptions come from the source.
  const messages = values => Object.fromEntries(Object.entries(values)
    .filter(([key]) => !EXTENSION_META_KEYS.includes(key))
    .map(([key, value]) => [key, value?.message?.trim() ? value.message : undefined]))
  const normalize = isExtension ? messages : values => values
  const isLeaf = value => !isObject(value)
  const isTranslated = value => typeof value === 'string' && value !== ''
  const counted = normalize(source)

  return files
    .map(({ code, before, after }) => {
      before = normalize(before)
      after = normalize(after)
      let added = 0
      let updated = 0
      forEachChange(before, after, isLeaf, keyPath => {
        if (isTranslated(keyPath.reduce((object, key) => object?.[key], before))) updated++
        else added++
      })
      const oldPercent = formatPercent(coverage(before, counted, isLeaf, isTranslated))
      const newPercent = formatPercent(coverage(after, counted, isLeaf, isTranslated))
      const progress = oldPercent === newPercent ? newPercent : `${oldPercent} → ${newPercent}`
      const name = languageName(code)
      return { name, strings: added + updated, row: `| ${name} (\`${code}\`) | ${added} | ${updated} | ${progress} |` }
    })
    .filter(({ strings }) => strings > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
}

/** Prints the Markdown body of the translation PR for the working tree's changes. */
function summary() {
  // A file missing on one side is empty there, such as a new or removed
  // locale. Malformed files fail instead of hiding their row.
  const parse = (text, isExtension) => (isExtension ? JSON.parse(text) : readYaml(text)) ?? {}
  const readHead = (path, isExtension) => {
    const tracked = lines(git('ls-tree', '--name-only', 'HEAD', '--', path)).length > 0
    return tracked ? parse(git('show', `HEAD:${path}`), isExtension) : {}
  }
  const readWorkingTree = (path, isExtension) => {
    const fullPath = join(ROOT, path)
    return existsSync(fullPath) ? parse(readFileSync(fullPath, 'utf8'), isExtension) : {}
  }
  const changedFiles = (pathspec, isExtension, toCode) => {
    const paths = new Set([
      ...lines(git('diff', '--name-only', 'HEAD', '--', pathspec)),
      ...lines(git('ls-files', '--others', '--exclude-standard', '--', pathspec))
    ])
    return [...paths]
      .filter(path => !SOURCE_FILES.has(path))
      .map(path => ({ code: toCode(path), before: readHead(path, isExtension), after: readWorkingTree(path, isExtension) }))
  }

  const sections = [
    {
      title: 'App',
      rows: summarizeLocales(
        changedFiles(LOCALE_FILES, false, path => path.split('/').at(-1).replace(/\.yaml$/, '')),
        loadYaml(readFileSync(join(LOCALES_DIR, 'en-US.yaml'), 'utf8')),
        false
      )
    },
    {
      title: 'Browser extension',
      rows: summarizeLocales(
        changedFiles(EXTENSION_FILES, true, path => path.split('/').at(-2)),
        JSON.parse(readFileSync(join(EXTENSION_LOCALES_DIR, 'en/messages.json'), 'utf8')),
        true
      )
    }
  ].filter(({ rows }) => rows.length > 0)

  const strings = sections.reduce((sum, { rows }) => sum + rows.reduce((count, row) => count + row.strings, 0), 0)
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`
  const output = [`Adds or updates ${plural(strings, 'string')}.`]
  for (const { title, rows } of sections) {
    output.push(
      '',
      `### ${title}: ${plural(rows.length, 'language')}`,
      '',
      '| Language | New | Updated | Translated |',
      '| --- | ---: | ---: | ---: |',
      ...rows.map(({ row }) => row)
    )
  }
  console.log(output.join('\n'))
}

function main() {
  const [command, base] = process.argv.slice(2)
  if (command === 'download') {
    download()
  } else if (command === 'summary') {
    summary()
  } else if (command === 'prepare-upload' && base) {
    prepareUpload(base)
  } else {
    console.error('Usage:\n  node _scripts/i18n/crowdinPostprocess.mjs download\n  node _scripts/i18n/crowdinPostprocess.mjs summary\n  node _scripts/i18n/crowdinPostprocess.mjs prepare-upload <base commit>')
    process.exitCode = 1
  }
}

if (import.meta.main) main()
