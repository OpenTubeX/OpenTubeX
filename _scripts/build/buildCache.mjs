import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.join(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)

/**
 * Reuses a native helper built from the same inputs. The build workflow keeps
 * `.cache/native` between runs, so unchanged helpers skip their toolchains.
 * @param {string} name one directory per helper and target
 * @param {{ files: string[], values?: string[] }} inputs repository-relative
 * files and other values, such as tool versions, that determine the output
 * @param {string[]} outputs file names that `build` writes
 * @param {(directory: string) => Promise<void>} build writes `outputs` into `directory`
 * @param {string} destination directory to copy `outputs` to, absolute or relative to the repository
 */
export async function cachedBuild(name, { files, values = [] }, outputs, build, destination) {
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(`${file}\0`).update(await readFile(path.join(root, file))).update('\0')
  }
  for (const value of values) hash.update(`${value}\0`)
  const key = hash.digest('hex').slice(0, 24)
  const parent = path.join(root, '.cache/native', name)
  const target = path.resolve(root, destination)
  const directory = await prepare(parent, key, outputs, build)
  await mkdir(target, { recursive: true })
  for (const file of outputs) await copyFile(path.join(directory, file), path.join(target, file))
}

async function prepare(parent, key, outputs, build) {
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
  // CI builds one at a time, so keep only the newest build there to bound the
  // cache. Elsewhere, another build could still be copying an older entry, so
  // leave them to `pnpm run clean`.
  if (process.env.CI) {
    for (const entry of await readdir(parent)) {
      if (entry !== key) await rm(path.join(parent, entry), { recursive: true, force: true })
    }
  }
  return directory
}

/**
 * Builds a Node-API addon from the binding.gyp and sources in `sourceDirectory`.
 * @param {string} addon its target name, which is also its file name
 * @param {string} sourceDirectory relative to the repository
 * @param {string} arch
 * @param {string} destination directory to copy the addon to
 */
export async function buildNodeAddon(addon, sourceDirectory, arch = process.arch, destination = 'dist') {
  const sources = (await readdir(path.join(root, sourceDirectory))).sort()
  await cachedBuild(`${addon}-${arch}`, {
    files: ['_scripts/build/buildCache.mjs', ...sources.map(file => `${sourceDirectory}/${file}`)],
    // The addon only uses Node-API, so it depends on the Node major version, not the exact headers.
    values: [require('node-gyp/package.json').version, process.versions.node.split('.')[0]]
  }, [`${addon}.node`], async target => {
    // Compile a private copy, so builds for other architectures running at the
    // same time cannot swap their outputs.
    const workspace = path.join(target, 'source')
    await mkdir(workspace)
    for (const file of sources) await copyFile(path.join(root, sourceDirectory, file), path.join(workspace, file))
    const args = [require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild', `--arch=${arch}`]
    // Use the local Node headers when present so builds do not fail on transient
    // nodejs.org timeouts.
    const nodeDirectory = path.join(process.execPath, '../..')
    if (existsSync(path.join(nodeDirectory, 'include/node/node_api.h'))) args.push(`--nodedir=${nodeDirectory}`)
    const result = spawnSync(process.execPath, args, { cwd: workspace, stdio: 'inherit' })
    if (result.error || result.status !== 0) throw new Error(`Could not build ${addon}`, { cause: result.error })
    await copyFile(path.join(workspace, `build/Release/${addon}.node`), path.join(target, `${addon}.node`))
    await rm(workspace, { recursive: true, force: true })
  }, destination)
}
