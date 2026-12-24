import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Usage: node _scripts/generate/homepageScreenshots.mjs [WEBSITE]
// Takes the pictures of the app on the website's homepage. See docs/screenshots/README.md.
const root = fileURLToPath(new URL('../..', import.meta.url))
const website = path.resolve(process.argv[2] ?? path.join(root, '../opentubex.github.io'))
const destination = path.join(website, 'src/assets/home')
const results = path.join(root, 'e2e/results/homepage')

if (!existsSync(destination)) {
  console.error(`There is no website checkout at ${website}. Pass its path as an argument.`)
  process.exit(1)
}
let sharp
try {
  // The website already depends on it.
  sharp = createRequire(path.join(website, 'package.json'))('sharp')
} catch {
  console.error(`Run "bun install" in ${website} first.`)
  process.exit(1)
}

await rm(results, { recursive: true, force: true })
const { status } = spawnSync(process.execPath, [
  createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test', '-c', 'e2e/screenshots/homepage.config.mjs',
], { cwd: root, stdio: 'inherit' })
if (status !== 0) {
  console.error(`Some pictures are missing, so the website stays as it is. See ${results}.`)
  process.exit(1)
}

/** Raw pixels with transparency. */
const pixels = image => sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })

/** Calculates the transparency from the same picture on black and on white. */
async function unblend(name) {
  const [black, white] = await Promise.all([pixels(`${name}.black.png`), pixels(`${name}.white.png`)])
  const data = Buffer.alloc(black.data.length)
  for (let i = 0; i < data.length; i += 4) {
    let difference = 0
    for (let c = 0; c < 3; c++) difference += white.data[i + c] - black.data[i + c]
    const alpha = 1 - Math.max(0, difference) / 3 / 255
    if (alpha < 0.004) continue
    for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.round(black.data[i + c] / alpha))
    data[i + 3] = Math.round(alpha * 255)
  }
  return sharp(data, { raw: black.info })
}

/** Cuts off everything outside the round corners. */
async function round(file, radius) {
  const { width, height } = await sharp(file).metadata()
  const mask = `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}"/></svg>`
  return sharp(file).ensureAlpha().composite([{ input: Buffer.from(mask), blend: 'dest-in' }])
}

/**
 * Most pictures are exactly the same in every run. The Ambient Mode glow and the edges of some letters
 * differ a little, which nobody can see. Even a changed digit moves some pixels by far more than this.
 */
async function looksTheSame(before, after) {
  const [a, b] = await Promise.all([pixels(before), pixels(after)])
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) return false
  let sum = 0
  for (let i = 0; i < a.data.length; i++) {
    const difference = Math.abs(a.data[i] - b.data[i])
    if (difference > 48) return false
    sum += difference
  }
  return sum / a.data.length < 1
}

const pictures = new Map()
const positions = {}
// The directory of a second attempt ends with "-retry1", so its pictures replace those of the failed one.
for (const directory of (await readdir(results)).sort()) {
  const file = path.join(results, directory, 'pictures.json')
  if (!existsSync(file)) continue
  const run = JSON.parse(await readFile(file, 'utf8'))
  Object.assign(positions, run.positions)
  for (const [name, { radius }] of Object.entries(run.pictures)) {
    pictures.set(name, { radius, source: path.join(results, directory, name) })
  }
}

// Everything is converted before the first file is written, so a failure replaces nothing.
const changed = new Map()
await Promise.all([...pictures].map(async ([name, { radius, source }]) => {
  // Only for comparing with the parts the website draws itself.
  if (name.startsWith('reference-') || name.endsWith('.white')) return
  const [picture] = name.split('.')
  const image = name.endsWith('.black')
    ? await unblend(source.replace(/\.black$/, ''))
    : radius ? await round(`${source}.png`, radius) : sharp(`${source}.png`).removeAlpha()
  const webp = await image.webp({ quality: 88, effort: 6 }).toBuffer()
  const file = path.join(destination, `${picture}.webp`)
  if (!existsSync(file) || !await looksTheSame(file, webp)) changed.set(picture, webp)
}))

for (const [picture, webp] of changed) await writeFile(path.join(destination, `${picture}.webp`), webp)
const sorted = Object.keys(positions).sort().map(name => `  ${JSON.stringify(name)}: ${JSON.stringify(positions[name])}`)
await writeFile(path.join(destination, 'positions.json'), `{\n${sorted.join(',\n')}\n}\n`)

console.log(changed.size === 0
  ? 'The pictures on the homepage are up to date.'
  : `Replaced these pictures in ${destination}:\n${[...changed.keys()].sort().map(name => `  ${name}`).join('\n')}`)
console.log(`The homepage draws the player, its menu, the SponsorBlock notice, the mini player and the command palette itself.\nCompare them with watch, player-menu, sponsorblock, phone-watch, phone-player-menu, phone-sponsorblock, reference-mini and reference-palette in ${results}.`)
