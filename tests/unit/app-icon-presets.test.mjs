import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { generateAppIconPresets } from '../../_scripts/brand/generate-app-icon-presets.mjs'
import { APP_ICON_PRESETS } from '../../src/appIconPresets.js'

const output = mkdtempSync(join(tmpdir(), 'opentubex-app-icons-'))
after(() => rmSync(output, { recursive: true, force: true }))
generateAppIconPresets(output)
const read = path => readFileSync(join(output, path), 'utf8')

test('every app icon preset has a unique launcher alias, translations and packaged artwork', () => {
  const manifest = read('AndroidManifest.xml')
  const aliases = [...manifest.matchAll(/<activity-alias\b[\s\S]*?<\/activity-alias>/g)].map(([alias]) => alias)
    .filter(alias => alias.includes('android:targetActivity=".LauncherActivity"'))
  assert.equal(aliases.length, APP_ICON_PRESETS.length + 1)
  // The app would leave the launcher of everyone who had picked the removed preset.
  const retired = aliases.find(alias => alias.includes('org.opentubex.app.launcher.hotPink"'))
  assert.match(retired, /android:icon="@mipmap\/ic_launcher"/)
  assert.match(retired, /android:banner="@drawable\/tv_banner"/)
  assert.equal(new Set(APP_ICON_PRESETS.map(({ id }) => id)).size, APP_ICON_PRESETS.length)
  assert.equal(aliases.filter(alias => alias.includes('android:enabled="true"')).length, 1)
  assert.doesNotMatch(manifest.match(/<activity\b[\s\S]*?<\/activity>/)[0], /android.intent.category.LAUNCHER/)
  for (const { id, translationKey, foreground, background } of APP_ICON_PRESETS) {
    const alias = aliases.find(alias => alias.includes(`org.opentubex.app.launcher.${id}"`))
    assert.ok(alias, id)
    assert.match(alias, /android:targetActivity=".LauncherActivity"/)
    // Android TV and Google TV list only apps in their own launcher category.
    assert.match(alias, /android.intent.category.LEANBACK_LAUNCHER/)
    for (const variant of ['main', 'dev', 'debug']) {
      const svg = read(`previews/${variant}/${id}.svg`)
      assert.match(svg, /<path /)
      assert.doesNotMatch(svg, /<image\b/, 'SVG image previews must be self-contained, including Dev/Nightly backgrounds')
      if (id === 'default') continue
      assert.match(svg, new RegExp(`fill="${foreground}"`))
      assert.match(svg, new RegExp(`fill="${background}"`))
      assert.ok(existsSync(join(output, `android/${variant}/res/drawable/ic_preset_${id.toLowerCase()}.xml`)))
    }
    if (id === 'default') continue
    assert.ok(translationKey, id)
    const adaptive = read(`android/main/res/mipmap-anydpi-v26/ic_preset_${id.toLowerCase()}.xml`)
    assert.match(adaptive, /<adaptive-icon/)
    assert.match(adaptive, /@drawable\/ic_preset_monochrome/)
  }
})
