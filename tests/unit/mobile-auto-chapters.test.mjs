import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compile, createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

const settingsSource = await readFile(new URL('../../src/renderer/components/Settings/Playback/PlayerSettings.vue', import.meta.url), 'utf8')
const row = settingsSource.match(/<FtSettingSwitchRow\s[^>]*?setting="autoOpenChapters"[^>]*?\/>/)?.[0]
assert.ok(row)
const render = compile(`<div>${row}</div>`)

test('automatically open chapters is hidden on Android', async () => {
  const app = createSSRApp({
    render,
    setup: () => ({ IS_CAPACITOR: true, t: key => key })
  })
  app.component('FtSettingSwitchRow', {
    setup: (_props, { attrs }) => () => h('div', { 'data-title': attrs.title })
  })
  const html = await renderToString(app)
  assert.equal(html.includes('Automatically Open Chapters'), false)
})
