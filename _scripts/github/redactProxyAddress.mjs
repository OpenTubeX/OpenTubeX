// Hides the public address of the YouTube proxy's connection in test results
// before CI uploads them. YouTube puts the address that made a request into
// its googlevideo URLs and responses, and Playwright traces and reports, iOS
// result bundles with their app and WebKit logs, and failure messages can
// contain them.
//
// Usage: node _scripts/github/redactProxyAddress.mjs DIRECTORY...
// Skips directories that don't exist, such as results of a run that stopped.
// Collects the public addresses that appear where YouTube puts them, then
// replaces every occurrence of them below the directories with x characters of
// the same length, so binary formats keep their offsets. Files in zip, gzip and
// zstd archives and SQLite databases are rewritten too. Prints the number of
// files it changed.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync, gzipSync, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { unzipSync, zipSync } from 'fflate'

// The ip parameter of googlevideo URLs, also with & escaped as \u0026 in JSON
// or %26 in nested URLs, in HAR query strings, and as a path segment of HLS
// manifest URLs, and the remoteHost of InnerTube responses.
const addressSources = [
  /(?:[?&]|\\u0026|%26)ip=([0-9A-Fa-f.:%]+)/g,
  /"name":"ip","value":"([0-9A-Fa-f.:%]+)"/g,
  /\/ip\/([0-9A-Fa-f.:%]+)\//g,
  /"remoteHost":"([0-9A-Fa-f.:%]+)"/g,
]

/** @param {string} address */
function isPublic(address) {
  const version = isIP(address)
  if (version === 4) {
    const [a, b] = address.split('.').map(Number)
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168))
  }
  return version === 6 && !/^(::1?$|f[cd]|fe80)/i.test(address)
}

/** @type {Set<string>} */
const addresses = new Set()

/** @param {string} text */
function collect(text) {
  for (const source of addressSources) {
    for (const [, raw] of text.matchAll(source)) {
      const address = raw.replaceAll('%3A', ':').replaceAll('%3a', ':')
      if (!isPublic(address)) continue
      addresses.add(address)
      if (address.includes(':')) addresses.add(address.replaceAll(':', '%3A'))
    }
  }
  return text
}

/** @param {string} text */
function redact(text) {
  for (const address of addresses) text = text.replaceAll(address, 'x'.repeat(address.length))
  return text
}

const zstdMagic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const gzipMagic = Buffer.from([0x1f, 0x8b])
const zipMagic = Buffer.from('PK\x03\x04', 'latin1')
// Playwright's HTML report embeds its data as a zip in a data URL.
const embeddedZip = /(data:application\/zip;base64,)([A-Za-z0-9+/=]+)/g

/**
 * Applies `edit` to the text in `data`, looking into archives.
 * @param {Buffer} data
 * @param {(text: string) => string} edit
 * @returns {Buffer | null} The edited data, or null when unchanged.
 */
function editBytes(data, edit) {
  if (data.subarray(0, 4).equals(zstdMagic)) {
    const inner = editBytes(zstdDecompressSync(data), edit)
    return inner && zstdCompressSync(inner)
  }
  if (data.subarray(0, 2).equals(gzipMagic)) {
    const inner = editBytes(gunzipSync(data), edit)
    return inner && gzipSync(inner)
  }
  if (data.subarray(0, 4).equals(zipMagic)) {
    const files = unzipSync(data)
    let changed = false
    for (const [name, content] of Object.entries(files)) {
      const inner = editBytes(Buffer.from(content.buffer, content.byteOffset, content.byteLength), edit)
      if (inner) {
        files[name] = inner
        changed = true
      }
    }
    return changed ? Buffer.from(zipSync(files)) : null
  }
  const text = data.toString('latin1')
  const edited = edit(text).replace(embeddedZip, (match, prefix, base64) => {
    const inner = editBytes(Buffer.from(base64, 'base64'), edit)
    return inner ? prefix + inner.toString('base64') : match
  })
  return edited === text ? null : Buffer.from(edited, 'latin1')
}

/**
 * Applies `edit` to every text value in the SQLite database at `path`.
 * @param {string} path
 * @param {(text: string) => string} edit
 */
function editDatabase(path, edit) {
  // xcresult databases declare foreign keys that SQLite can't check.
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: false })
  database.function('edit', { deterministic: true }, value => typeof value === 'string' ? edit(value) : value)
  let changes = 0
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
  for (const { name: table } of tables) {
    for (const { name: column } of database.prepare(`PRAGMA table_info("${table}")`).all()) {
      changes += Number(database.prepare(`UPDATE "${table}" SET "${column}" = edit("${column}") WHERE typeof("${column}") = 'text' AND edit("${column}") != "${column}"`).run().changes)
    }
  }
  database.close()
  return changes > 0
}

/** @param {(text: string) => string} edit */
function editFiles(edit) {
  let changed = 0
  for (const root of process.argv.slice(2).filter(root => existsSync(root))) {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const path = join(entry.parentPath, entry.name)
      if (entry.name.endsWith('.sqlite3')) {
        if (editDatabase(path, edit)) changed++
        continue
      }
      const edited = editBytes(readFileSync(path), edit)
      if (edited) {
        writeFileSync(path, edited)
        changed++
      }
    }
  }
  return changed
}

editFiles(collect)
console.log(`Redacted ${addresses.size} addresses in ${addresses.size > 0 ? editFiles(redact) : 0} files`)
