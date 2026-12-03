// Hides the public address of the YouTube proxy's connection in iOS test
// results before CI uploads them. googlevideo URLs carry the address that
// requested them, and the app and WebKit logs, console messages and failure
// descriptions in a result bundle can contain such URLs.
//
// Usage: node _scripts/iosRedactResults.mjs DIRECTORY...
// Rewrites every file below the directories in place and prints the number of
// files it changed.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'

// Also matches & escaped as \u0026 in JSON, %26 in nested URLs, and the
// /ip/ path segment of HLS manifest URLs. The address becomes x characters of
// the same length, so binary formats keep their offsets.
const address = /((?:[?&]|\\u0026|%26)ip=|\/ip\/)([0-9A-Fa-f.:%]+)/g

/** @param {string} text */
function redact(text) {
  return text.replace(address, (_, name, value) => name + 'x'.repeat(value.length))
}

const zstdMagic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/**
 * @param {Buffer} data
 * @returns {Buffer | null} The redacted data, or null when unchanged.
 */
function redactBytes(data) {
  if (data.subarray(0, 4).equals(zstdMagic)) {
    const inner = redactBytes(zstdDecompressSync(data))
    return inner && zstdCompressSync(inner)
  }
  const text = data.toString('latin1')
  const redacted = redact(text)
  return redacted === text ? null : Buffer.from(redacted, 'latin1')
}

/** @param {string} path */
function redactDatabase(path) {
  // xcresult databases declare foreign keys that SQLite can't check.
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: false })
  database.function('redact', { deterministic: true }, value => typeof value === 'string' ? redact(value) : value)
  let changes = 0
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
  for (const { name: table } of tables) {
    for (const { name: column } of database.prepare(`PRAGMA table_info("${table}")`).all()) {
      changes += Number(database.prepare(`UPDATE "${table}" SET "${column}" = redact("${column}") WHERE typeof("${column}") = 'text' AND redact("${column}") != "${column}"`).run().changes)
    }
  }
  database.close()
  return changes > 0
}

let changed = 0
for (const root of process.argv.slice(2)) {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    if (entry.name.endsWith('.sqlite3')) {
      if (redactDatabase(path)) changed++
      continue
    }
    const redacted = redactBytes(readFileSync(path))
    if (redacted) {
      writeFileSync(path, redacted)
      changed++
    }
  }
}
console.log(`Redacted the proxy address in ${changed} files`)
