import assert from 'node:assert/strict'
import test from 'node:test'

import { findPromotedApk, findUpdateApk } from '../../src/renderer/helpers/androidAppUpdate.js'

const DIGEST = `sha256:${'a'.repeat(64)}`

function release(tagName, names) {
  return {
    tag_name: tagName,
    assets: names.map((name, index) => ({
      name,
      browser_download_url: `https://github.com/OpenTubeX/OpenTubeX/releases/download/${tagName}/${name}`,
      digest: DIGEST,
      size: 1000 + index
    }))
  }
}

// The asset names _scripts/android/apks.py gives stable and nightly APKs
const stable = release('v0.40.0-beta', [
  'org.opentubex.app-0.40.0-beta-arm64-v8a.apk',
  'org.opentubex.app-0.40.0-beta-armeabi-v7a.apk',
  'org.opentubex.app-0.40.0-beta-lite-arm64-v8a.apk',
  'org.opentubex.app-0.40.0-beta-lite.apk',
  'org.opentubex.app-0.40.0-beta.apk',
])
const nightly = release('v0.40.0-nightly-4500', [
  'opentubex-0.40.0-nightly-4500-android-arm64-v8a.apk',
  'opentubex-0.40.0-nightly-4500-android-lite-arm64-v8a.apk',
  'opentubex-0.40.0-nightly-4500-android-lite-universal.apk',
  'opentubex-0.40.0-nightly-4500-android-universal.apk',
  'opentubex-alpha-0.40.0-nightly-4500-arm64-v8a.apk',
  'opentubex-alpha-0.40.0-nightly-4500-armeabi-v7a.apk',
])
const urlOf = (apk) => apk?.url.split('/').pop() ?? null

test('updates pick the APK of the installed app for the preferred ABI', () => {
  const arm64 = ['arm64-v8a', 'armeabi-v7a', 'armeabi']
  assert.equal(urlOf(findUpdateApk(stable, { packageName: 'org.opentubex.app', abis: arm64 })), 'org.opentubex.app-0.40.0-beta-arm64-v8a.apk')
  assert.equal(urlOf(findUpdateApk(stable, { packageName: 'org.opentubex.app.lite', abis: arm64 })), 'org.opentubex.app-0.40.0-beta-lite-arm64-v8a.apk')
  assert.equal(urlOf(findUpdateApk(nightly, { packageName: 'org.opentubex.app.nightly', abis: arm64 })), 'opentubex-0.40.0-nightly-4500-android-arm64-v8a.apk')
  assert.equal(urlOf(findUpdateApk(nightly, { packageName: 'org.opentubex.app.nightly.lite', abis: arm64 })), 'opentubex-0.40.0-nightly-4500-android-lite-arm64-v8a.apk')
  assert.deepEqual(findUpdateApk(stable, { packageName: 'org.opentubex.app', abis: arm64 }), {
    url: 'https://github.com/OpenTubeX/OpenTubeX/releases/download/v0.40.0-beta/org.opentubex.app-0.40.0-beta-arm64-v8a.apk',
    digest: DIGEST,
    size: 1000
  })
})

test('the alpha updates only to the alpha APKs of nightlies', () => {
  const alpha = { packageName: 'org.opentubex.app.alpha', abis: ['arm64-v8a', 'armeabi-v7a'] }
  assert.equal(urlOf(findUpdateApk(nightly, alpha)), 'opentubex-alpha-0.40.0-nightly-4500-arm64-v8a.apk')
  assert.equal(urlOf(findUpdateApk(nightly, { ...alpha, abis: ['armeabi-v7a'] })), 'opentubex-alpha-0.40.0-nightly-4500-armeabi-v7a.apk')
  assert.equal(findUpdateApk(nightly, { ...alpha, abis: ['x86_64'] }), null)
  assert.equal(findUpdateApk(nightly, { ...alpha, packageName: 'org.opentubex.app.alpha.lite' }), null)
  assert.equal(findUpdateApk(stable, alpha), null)
  // A nightly whose alpha build failed
  const withoutAlpha = { ...nightly, assets: nightly.assets.filter(({ name }) => !name.includes('-alpha-')) }
  assert.equal(findUpdateApk(withoutAlpha, alpha), null)
})

test('updates fall back to the universal APK', () => {
  const x86 = ['x86_64', 'x86']
  assert.equal(urlOf(findUpdateApk(stable, { packageName: 'org.opentubex.app.lite', abis: x86 })), 'org.opentubex.app-0.40.0-beta-lite.apk')
  assert.equal(urlOf(findUpdateApk(nightly, { packageName: 'org.opentubex.app.nightly', abis: ['riscv64'] })), 'opentubex-0.40.0-nightly-4500-android-universal.apk')
})

test('updates skip releases of another app and unverifiable assets', () => {
  const arm64 = ['arm64-v8a']
  // Nightlies and development builds are separate apps
  assert.equal(findUpdateApk(stable, { packageName: 'org.opentubex.app.nightly', abis: arm64 }), null)
  assert.equal(findUpdateApk(nightly, { packageName: 'org.opentubex.app', abis: arm64 }), null)
  assert.equal(findUpdateApk(nightly, { packageName: 'org.opentubex.app.dev', abis: arm64 }), null)

  const withoutDigest = structuredClone(stable)
  for (const asset of withoutDigest.assets) asset.digest = null
  assert.equal(findUpdateApk(withoutDigest, { packageName: 'org.opentubex.app', abis: arm64 }), null)

  // An asset hosted elsewhere falls back to the universal APK
  const moved = structuredClone(stable)
  moved.assets[0].browser_download_url = 'https://example.com/org.opentubex.app-0.40.0-beta-arm64-v8a.apk'
  assert.equal(urlOf(findUpdateApk(moved, { packageName: 'org.opentubex.app', abis: arm64 })), 'org.opentubex.app-0.40.0-beta.apk')
})

test('nightly installations update to stable releases that the F-Droid repository rebuilt for them', () => {
  const sha256 = 'b'.repeat(64)
  // The shape of the repository's index-v2.json
  const version = (versionName, abi, name) => ({
    manifest: { versionName, versionCode: 1, nativecode: [abi] },
    file: { name, sha256, size: 2000 }
  })
  const index = {
    packages: {
      'org.opentubex.app.nightly': {
        versions: {
          a: version('0.40.0', 'x86_64', '/opentubex-0.40.0-android-x86_64.apk'),
          b: version('0.40.0', 'arm64-v8a', '/opentubex-0.40.0-android-arm64-v8a.apk'),
          c: version('0.40.0-nightly-4500', 'arm64-v8a', '/opentubex-0.40.0-nightly-4500-android-arm64-v8a.apk')
        }
      }
    }
  }
  const installation = { packageName: 'org.opentubex.app.nightly', abis: ['arm64-v8a', 'armeabi-v7a'] }
  assert.deepEqual(findPromotedApk(index, installation, '0.40.0'), {
    url: 'https://fdroid.opentubex.org/repo/opentubex-0.40.0-android-arm64-v8a.apk',
    digest: `sha256:${sha256}`,
    size: 2000
  })
  assert.equal(findPromotedApk(index, installation, '0.41.0'), null)
  assert.equal(findPromotedApk(index, { ...installation, abis: ['armeabi-v7a'] }, '0.40.0'), null)
  assert.equal(findPromotedApk(index, { ...installation, packageName: 'org.opentubex.app.nightly.lite' }, '0.40.0'), null)

  // File names stay inside the repository
  index.packages['org.opentubex.app.nightly'].versions.b.file.name = '/../evil.apk'
  assert.equal(findPromotedApk(index, installation, '0.40.0'), null)
})
