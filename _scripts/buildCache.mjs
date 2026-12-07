import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

/**
 * Reuses a native helper built from the same inputs. The build workflow keeps
 * `.cache/native` between runs, so unchanged helpers skip their toolchains.
 * @param {string} name one directory per helper and target
 * @param {{ files: string[], values?: string[] }} inputs repository-relative
 * files and other values, such as tool versions, that determine the output
 * @param {string[]} outputs file names that `build` writes
 * @param {(directory: string) => Promise<void>} build writes `outputs` into `directory`
 * @returns {Promise<string>} the directory that holds `outputs`
 */
export async function cachedBuild(name, { files, values = [] }, outputs, build) {
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(`${file}\0`).update(await readFile(path.join(root, file))).update('\0')
  }
  for (const value of values) hash.update(`${value}\0`)
  const key = hash.digest('hex').slice(0, 24)
  const parent = path.join(root, '.cache/native', name)
  const directory = path.join(parent, key)
  const isComplete = () => outputs.every(file => existsSync(path.join(directory, file)))
  if (isComplete()) return directory

  // Build in a directory of our own and publish it whole, so neither an
  // interrupted build nor one running in parallel, such as the dev runner
  // next to an E2E pack, can leave or remove files the other is using.
  await mkdir(parent, { recursive: true })
  const temporary = await mkdtemp(path.join(parent, `${key}.tmp-`))
  try {
    await build(temporary)
    await rename(temporary, directory)
  } catch (error) {
    // A parallel build published the same inputs first.
    if (!isComplete()) throw error
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
  // Keep only the newest build, besides other builds that are still running.
  for (const entry of await readdir(parent)) {
    if (entry !== key && !entry.includes('.tmp-')) await rm(path.join(parent, entry), { recursive: true, force: true })
  }
  return directory
}
