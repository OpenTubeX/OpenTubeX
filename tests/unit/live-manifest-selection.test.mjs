import assert from 'node:assert/strict'
import test from 'node:test'

import { loadLocalVideo } from '../helpers/watch-local-load.mjs'

/** The manifest that a live stream, or one that ended recently, plays from. */
async function selectManifest({ ended = false, androidHls = null, androidDash = null, ...manifests } = {}) {
  const { watch, errors } = await loadLocalVideo({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Stream', duration: 42, start_timestamp: new Date(0), is_live: !ended, is_post_live_dvr: ended },
    page: [],
    streaming_data: { formats: [], adaptive_formats: [], ...manifests },
  }, { videoInfo: { androidLiveHlsManifestUrl: androidHls, androidLiveDashManifestUrl: androidDash } })
  assert.deepEqual(errors, [])
  return { src: watch.manifestSrc, type: watch.manifestMimeType }
}

test('ongoing streams and premieres use WEB HLS even when DASH is available', async () => {
  for (const duration of [30, 21600]) {
    const hls = `https://example.com/manifest_duration/${duration}/live.m3u8`
    assert.deepEqual(await selectManifest({
      hls_manifest_url: hls,
      dash_manifest_url: 'https://example.com/live.mpd',
      androidHls: 'https://example.com/android.m3u8',
      androidDash: 'https://example.com/android.mpd',
    }), { src: hls, type: 'hls' })
  }
})

test('uses Android HLS when WEB omits its live manifest', async () => {
  assert.deepEqual(await selectManifest({ androidHls: 'https://example.com/android.m3u8' }), { src: 'https://example.com/android.m3u8', type: 'hls' })
})

test('keeps a missing live HLS source null so playback engine fallback can recover', async () => {
  assert.deepEqual(await selectManifest({ dash_manifest_url: 'https://example.com/live.mpd', androidDash: 'https://example.com/android.mpd' }), { src: null, type: 'hls' })
})

test('recently ended streams retain their remote DASH fallback', async () => {
  assert.deepEqual(await selectManifest({
    ended: true,
    dash_manifest_url: 'https://example.com/post-live.mpd',
    hls_manifest_url: 'https://example.com/post-live.m3u8',
  }), { src: 'https://example.com/post-live.mpd', type: 'dash' })
})

test('recently ended streams retain HLS when no remote DASH is available', async () => {
  assert.deepEqual(await selectManifest({ ended: true, androidHls: 'https://example.com/post-live.m3u8' }), { src: 'https://example.com/post-live.m3u8', type: 'hls' })
})

test('recently ended streams retain Android DASH when WEB DASH is missing and HLS is limited or absent', async () => {
  for (const hls of [null, 'https://example.com/manifest_duration/30/post-live.m3u8']) {
    assert.deepEqual(await selectManifest({ ended: true, hls_manifest_url: hls, androidDash: 'https://example.com/android-post-live.mpd' }), { src: 'https://example.com/android-post-live.mpd', type: 'dash' })
  }
})

test('recently ended streams keep longer HLS windows instead of substituting Android DASH', async () => {
  const hls = 'https://example.com/manifest_duration/21600/post-live.m3u8'
  assert.deepEqual(await selectManifest({ ended: true, hls_manifest_url: hls, androidDash: 'https://example.com/android-post-live.mpd' }), { src: hls, type: 'hls' })
})
