import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { APP_ICON_PRESETS } from '../../src/appIconPresets.js'

const root = join(import.meta.dirname, '../..')
const write = (path, content) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}
// Icons of removed presets. Android keeps every launcher but the selected one
// disabled, so without its alias an updated app would vanish from the launcher.
const RETIRED_PRESETS = ['hotPink']
const bannerName = id => id === 'default' ? 'tv_banner' : `tv_banner_${id.toLowerCase()}`

export function generateAppIconPresets(outputRoot) {
  const namespace = 'http://schemas.android.com/apk/res/android'
  const master = readFileSync(join(root, '_scripts/brand/icon-master.svg'), 'utf8')

  for (const [source, suffix, artwork] of [
    ['main', '', 'master'], ['dev', '_dev', 'dev'], ['debug', '_nightly', 'nightly']
  ]) {
    const sourceRes = join(root, 'android/app/src', source, 'res')
    const res = join(outputRoot, 'android', source, 'res')
    const monochrome = readFileSync(join(sourceRes, `drawable/ic_launcher${suffix}_monochrome.xml`), 'utf8')
    const previews = join(outputRoot, 'previews', source)
    write(join(res, 'values/app_icon_variant.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="app_icon_variant" translatable="false">${source}</string></resources>\n`)
    const defaultIcon = readFileSync(join(root, `_scripts/brand/icon-${artwork}.svg`), 'utf8')
      .replace(/<image\b[^>]+\/>/, master.replace(/<svg\b[^>]*>|<\/svg>/g, ''))
      .replace(/[ \t]+$/gm, '')
    write(join(previews, 'default.svg'), defaultIcon)
    for (const { id, foreground, background } of APP_ICON_PRESETS.slice(1)) {
      const resource = `ic_preset_${id.toLowerCase()}`
      const vector = monochrome.replace(/android:fillColor="[^"]+"/g, `android:fillColor="${foreground}"`)
      write(join(res, `drawable/${resource}.xml`), vector)
      if (source === 'main') {
        write(join(res, `mipmap-anydpi-v26/${resource}.xml`), `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="${namespace}">
    <background android:drawable="@color/${resource}" />
    <foreground android:drawable="@drawable/${resource}" />
    <monochrome android:drawable="@drawable/ic_preset_monochrome" />
</adaptive-icon>
`)
      }
      // Use the exact Android geometry, including Dev/Nightly badges, in previews.
      const groups = [...vector.matchAll(/<group\b([\s\S]*?)>([\s\S]*?)<\/group>/g)].map(([, attributes, paths]) => {
        const attr = name => attributes.match(new RegExp(`android:${name}="([^"]+)"`))?.[1] ?? '0'
        const svgPaths = [...paths.matchAll(/android:pathData="([^"]+)"/g)]
          .map(([, d]) => `<path d="${d}"/>`).join('')
        return `<g transform="translate(${attr('translateX')} ${attr('translateY')}) scale(${attr('scaleX')} ${attr('scaleY')})">${svgPaths}</g>`
      }).join('')
      write(join(previews, `${id}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="230.4" fill="${background}"/><g fill="${foreground}">${groups}</g></svg>\n`)
    }
    write(join(res, 'drawable/ic_preset_monochrome.xml'), monochrome)
  }

  write(join(outputRoot, 'android/main/res/values/app_icon_presets.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
${APP_ICON_PRESETS.slice(1).map(({ id, background }) => `    <color name="ic_preset_${id.toLowerCase()}">${background}</color>`).join('\n')}
</resources>
`)

  const [backgroundStart, backgroundEnd] = master
    .match(/<linearGradient\b[\s\S]*?stop-color="#(\w{6})"[\s\S]*?stop-color="#(\w{6})"/)
    .slice(1)
    .map(color => `#${color.toUpperCase()}`)
  for (const { id, foreground = '#FFFFFF', background } of APP_ICON_PRESETS) {
    write(join(outputRoot, `android/main/res/drawable/${bannerName(id)}.xml`),
      tvBanner(master, { foreground, backgroundStart: background ?? backgroundStart, backgroundEnd: background ?? backgroundEnd }))
  }

  const manifestPath = join(root, 'android/app/src/main/AndroidManifest.xml')
  const aliases = [...APP_ICON_PRESETS.map(({ id }) => id), ...RETIRED_PRESETS].map(id => {
    const artwork = RETIRED_PRESETS.includes(id) ? 'default' : id
    const icon = artwork === 'default' ? 'ic_launcher' : `ic_preset_${artwork.toLowerCase()}`
    return `        <activity-alias
            android:name="org.opentubex.app.launcher.${id}"
            android:targetActivity=".LauncherActivity"
            android:enabled="${id === 'default'}"
            android:exported="true"
            android:label="@string/app_name"
            android:icon="@mipmap/${icon}"
            android:banner="@drawable/${bannerName(artwork)}">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity-alias>`
  }).join('\n\n')
  const manifest = readFileSync(manifestPath, 'utf8')
  write(join(outputRoot, 'AndroidManifest.xml'), manifest.replace(/ {8}<!-- App icon presets:start -->[\s\S]*? {8}<!-- App icon presets:end -->/,
    `        <!-- App icon presets:start -->\n${aliases}\n        <!-- App icon presets:end -->`))
}

/**
 * The Android TV launcher shows a 320 × 180 dp banner instead of the icon: the
 * mark and wordmark on the icon's background.
 * @param {string} master The launcher icon, whose group holds the mark in its own coordinates
 * @param {{ foreground: string, backgroundStart: string, backgroundEnd: string }} colors
 */
function tvBanner(master, { foreground, backgroundStart, backgroundEnd }) {
  const round = value => Number(value.toFixed(4))
  const markPaths = [...master.matchAll(/<path d="([^"]+)" fill="#ffffff"\/>/g)].map(([, d]) => d)
  const wordmark = readFileSync(join(root, '_scripts/brand/wordmark-paths.svg'), 'utf8').match(/\bd="([^"]+)"/)[1]
  // The mark's own square and the wordmark's glyph bounds (see generate-brand-masters.mjs)
  const markSize = 657.69397
  const word = { x: 12.0117, y: 78.8086, width: 1667.92, height: 282.422 }
  const markHeight = 64
  const wordHeight = 30
  const gap = 12
  const markScale = markHeight / markSize
  const wordScale = wordHeight / word.height
  const start = (320 - markHeight - gap - word.width * wordScale) / 2
  const path = d => `        <path\n            android:fillColor="${foreground}"\n            android:pathData="${d}" />`
  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="320dp"
    android:height="180dp"
    android:viewportWidth="320"
    android:viewportHeight="180">
    <path android:pathData="M0,0h320v180h-320z">
        <aapt:attr name="android:fillColor">
            <gradient
                android:type="linear"
                android:startX="0"
                android:startY="0"
                android:endX="0"
                android:endY="180"
                android:startColor="${backgroundStart}"
                android:endColor="${backgroundEnd}" />
        </aapt:attr>
    </path>
    <group
        android:translateX="${round(start)}"
        android:translateY="${round((180 - markHeight) / 2)}"
        android:scaleX="${round(markScale)}"
        android:scaleY="${round(markScale)}">
${markPaths.map(path).join('\n')}
    </group>
    <group
        android:translateX="${round(start + markHeight + gap - word.x * wordScale)}"
        android:translateY="${round((180 - wordHeight) / 2 - word.y * wordScale)}"
        android:scaleX="${round(wordScale)}"
        android:scaleY="${round(wordScale)}">
${path(wordmark)}
    </group>
</vector>
`
}

if (import.meta.main) {
  generateAppIconPresets(join(root, 'build/generated/app-icons'))
}
