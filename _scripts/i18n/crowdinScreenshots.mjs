// Uploads the pictures of `pnpm run screenshots:crowdin` to Crowdin and links the strings in them.
// See docs/screenshots/README.md.
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

// A string in every picture, such as a button of the header, only needs a few of them.
const MAX_PICTURES_PER_STRING = 3
const PROJECT_ID = 951743
const API = 'https://api.crowdin.com/api/v2'
const results = path.join(import.meta.dirname, '../../e2e/results/crowdin')

const token = process.env.CROWDIN_PERSONAL_TOKEN
if (!token) {
  console.error('Set CROWDIN_PERSONAL_TOKEN to a Crowdin personal access token.')
  process.exit(1)
}

async function request(method, url, body, headers = { 'Content-Type': 'application/json' }) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body && headers) }, body })
    if (response.ok) return response.json()
    const text = await response.text()
    if (attempt === 5 || (response.status !== 429 && response.status < 500)) throw new Error(`${method} ${url}: ${response.status} ${text}`)
    await new Promise(resolve => setTimeout(resolve, attempt * 2000))
  }
}

/** @param {string} url */
async function list(url) {
  const items = []
  while (true) {
    const { data } = await request('GET', `${url}${url.includes('?') ? '&' : '?'}limit=500&offset=${items.length}`)
    items.push(...data.map(item => item.data))
    if (data.length < 500) return items
  }
}

// Crowdin escapes periods in keys, and keeps the quotes around quoted ones.
const normalize = key => key.replaceAll('\\.', '.').replaceAll('"', '')

const pictures = []
for (const directory of existsSync(results) ? await readdir(results, { withFileTypes: true }) : []) {
  if (!directory.isDirectory()) continue
  const folder = path.join(results, directory.name)
  for (const file of await readdir(folder)) {
    if (!file.endsWith('.json') || !existsSync(path.join(folder, file.replace(/json$/, 'png')))) continue
    pictures.push({ name: file.replace(/json$/, 'png'), folder, tags: JSON.parse(await readFile(path.join(folder, file), 'utf8')) })
  }
}
if (pictures.length === 0) {
  console.error('There are no pictures. Run "pnpm run screenshots:crowdin" first.')
  process.exit(1)
}

const project = `/projects/${PROJECT_ID}`
const [files, existing] = await Promise.all([list(`${project}/files`), list(`${project}/screenshots`)])
const source = files.find(file => file.path.endsWith('/static/locales/en-US.yaml'))
const strings = new Map((await list(`${project}/strings?fileId=${source.id}`)).map(string => [normalize(string.identifier), string.id]))

// Pictures with fewer strings show more about each of them.
const uses = new Map()
const unknown = new Set()
for (const picture of pictures.sort((a, b) => a.tags.length - b.tags.length)) {
  picture.tags = picture.tags.flatMap(({ key, ...position }) => {
    const stringId = strings.get(normalize(key))
    if (stringId === undefined) unknown.add(key)
    const count = uses.get(stringId) ?? 0
    if (stringId === undefined || count === MAX_PICTURES_PER_STRING) return []
    uses.set(stringId, count + 1)
    return [{ stringId, position }]
  })
}

let done = 0
// One that is already on Crowdin also loses the tags of its last upload.
const queue = pictures.filter(picture => picture.tags.length > 0 || existing.some(({ name }) => name === picture.name))
const skipped = pictures.length - queue.length
const total = queue.length
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let picture = queue.shift(); picture; picture = queue.shift()) {
    const { data: { id: storageId } } = await request('POST', '/storages', await readFile(path.join(picture.folder, picture.name)), {
      'Content-Type': 'image/png', 'Crowdin-API-FileName': picture.name,
    })
    const old = existing.find(({ name }) => name === picture.name)
    const { data: { id } } = old
      ? await request('PUT', `${project}/screenshots/${old.id}`, JSON.stringify({ storageId, name: picture.name }))
      : await request('POST', `${project}/screenshots`, JSON.stringify({ storageId, name: picture.name }))
    await request('PUT', `${project}/screenshots/${id}/tags`, JSON.stringify(picture.tags))
    console.log(`${++done}/${total} ${old ? 'Replaced' : 'Added'} ${picture.name} with ${picture.tags.length} strings`)
  }
}))

const names = new Set(pictures.map(({ name }) => name))
const stale = existing.filter(({ name }) => !names.has(name))
console.log(`${uses.size} of ${strings.size} strings have a picture.`)
if (skipped > 0) console.log(`Left out ${skipped} pictures whose strings all have enough others.`)
if (stale.length > 0) console.log(`Not taken in this run: ${stale.map(({ name }) => name).join(', ')}`)
if (unknown.size > 0) console.log(`Not on Crowdin: ${[...unknown].join(', ')}`)
