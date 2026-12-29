/**
 * Regenerates the default themes that the native Android interface shows on its
 * very first frame, before the core has resolved the theme of the settings. It
 * asks a build of the core, which needs a browser to evaluate the theme styles.
 *
 * Usage: node _scripts/android/defaultTheme.mjs
 * after building the core with _scripts/rspack/nativeCore.config.js
 */
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { chromium } from '@playwright/test'
import { DEFAULT_SYSTEM_THEMES } from '../../src/constants.js'
import { DEFAULT_SIGNAL_ACCENT_COLOR } from '../../src/signalTheme.js'

const root = join(import.meta.dirname, '../..')
const core = join(root, 'dist/native-core-assets/native-core')
const target = join(root, 'android/app/src/nativeUi/res/raw/default_theme.json')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }

const server = createServer(async (request, response) => {
  try {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname))
    const content = await readFile(join(core, path === '/' ? 'index.html' : path))
    response.setHeader('content-type', TYPES[extname(path)] ?? (path === '/' ? 'text/html' : 'application/octet-stream'))
    response.end(content)
  } catch {
    response.statusCode = 404
    response.end()
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const response = await page.goto(`http://127.0.0.1:${server.address().port}/`)
  if (!response.ok()) throw new Error(`Build the core first, ${core} has none`)
  const [light, dark] = await page.evaluate(async ({ themes, signalAccentColor }) => {
    const { port1, port2 } = new MessageChannel()
    window.postMessage('opentubex-core', '*', [port2])
    return Promise.all(Object.entries(themes).map(([scheme, baseTheme], id) => new Promise((resolve, reject) => {
      port1.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data)
        if (message.id !== id) return
        if (message.error) reject(new Error(message.error.message))
        else resolve(message.result)
      })
      port1.start()
      port1.postMessage(JSON.stringify({ id, method: 'theme.resolve', input: { baseTheme, dark: scheme === 'dark', signalAccentColor } }))
    })))
  }, { themes: DEFAULT_SYSTEM_THEMES, signalAccentColor: DEFAULT_SIGNAL_ACCENT_COLOR })
  await writeFile(target, `${JSON.stringify({ followsSystem: true, light, dark })}\n`)
  console.log(`Wrote ${target}`)
} finally {
  await browser.close()
  server.close()
}
