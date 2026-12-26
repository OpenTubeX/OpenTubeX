import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'

const repositoryRoot = path.resolve()

test('redirects fallback application paths into the portable data directory', async () => {
  const config = parse(await readFile(path.join(
    repositoryRoot,
    '_scripts',
    'windows',
    'interposer',
    'Config.yml'
  ), 'utf8'))
  const paths = [
    'C:\\Users\\Nico\\AppData\\Roaming\\OpenTubeX\\Cache\\index',
    'C:\\Users\\Nico\\AppData\\Local\\OpenTubeX\\Crashpad\\metadata',
    'C:\\Users\\Nico\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\OpenTubeX.lnk'
  ]

  for (const [index, source] of paths.entries()) {
    assert.match(source, new RegExp(config.FileRedirects[index].Pattern, 'i'))
    assert.match(
      config.FileRedirects[index].Replacement,
      /^%PORTABLE_EXECUTABLE_DIR%\\OpenTubeX-data\\/
    )
  }
})
