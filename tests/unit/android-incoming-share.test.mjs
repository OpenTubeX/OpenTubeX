import assert from 'node:assert/strict'
import test from 'node:test'

import { extractSharedMediaLink, extractSharedYoutubeLink } from '../../src/renderer/helpers/sharedYoutubeLink.js'
import { isVideoId } from '../../src/sharedUtils.js'
import { setUpApp } from '../helpers/app.mjs'
import { loadModules } from '../helpers/load-module.mjs'
import { mountComponent } from '../helpers/mount-component.mjs'

const id = 'abcdefghijk'
const video = { videoId: id, title: 'Shared video', lengthSeconds: 120, author: 'Channel', authorId: 'UC-channel', published: 100, liveNow: false }

test('shared text finds YouTube URLs among titles, punctuation and unrelated links', () => {
  for (const text of [
    `https://youtu.be/${id}?t=42`,
    `A title\nhttps://youtu.be/${id}?t=42`,
    `Read https://example.com first, then (https://youtu.be/${id}?t=42).`,
  ]) assert.equal(extractSharedYoutubeLink(text), `https://youtu.be/${id}?t=42`)
  for (const host of ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']) {
    assert.equal(extractSharedYoutubeLink(`${host}/watch?v=${id}`), `http://${host}/watch?v=${id}`)
  }
  assert.equal(extractSharedYoutubeLink(`https://www.youtube.com/shorts/${id}`), `https://www.youtube.com/shorts/${id}`)
  assert.equal(extractSharedYoutubeLink(`https://www.youtube.com/live/${id}`), `https://www.youtube.com/live/${id}`)
})

test('shared text rejects unsupported hosts, credentials and missing links', () => {
  for (const text of [undefined, '', 'Just a title', `https://youtube.com.evil.test/watch?v=${id}`, `https://evil.test/watch?v=${id}`, `https://user:pass@youtube.com/watch?v=${id}`, 'mailto:test@youtube.com', `https://youtube.com:999999/watch?v=${id}`]) {
    assert.equal(extractSharedYoutubeLink(text), null, text)
  }
})

test('short YouTube links require exactly one video ID path segment', () => {
  for (const path of ['invalid', '', `${id}extra`, `${id}/more`, 'watch?v=abcdefghijk']) {
    assert.equal(extractSharedYoutubeLink(`https://youtu.be/${path}`), null, path)
  }
  assert.equal(extractSharedYoutubeLink(`https://youtu.be/${id}/?t=42`), `https://youtu.be/${id}/?t=42`)
  assert.equal(extractSharedYoutubeLink(`https://youtu.be/invalid https://youtu.be/${id}`), `https://youtu.be/${id}`)
  assert.equal(extractSharedYoutubeLink('https://youtube.com/@channel'), 'https://youtube.com/@channel')
})

test('canonical watch links require an exact video ID before parser truncation', () => {
  for (const query of ['', '?v=', '?v=invalid', `?v=${id}X`, `?v=${id}%20`, '?v=abcdefghij%2F']) {
    assert.equal(extractSharedYoutubeLink(`https://youtube.com/watch${query}`), null, query)
  }
  const url = `https://youtube.com/watch?v=${id}&t=42&list=PL-test`
  assert.equal(extractSharedYoutubeLink(url), url)
  assert.equal(extractSharedYoutubeLink(`https://youtube.com/watch?v=${id}X ${url}`), url)
})

async function shareHandler(dispatch, { ytDlp = true } = {}) {
  const state = { value: null }
  const opened = []
  const externalMedia = []
  const toasts = []
  const errors = []
  const store = { dispatch: async (action, ...args) => action === 'hideSettingsWindow' ? undefined : dispatch(action, ...args), getters: { getCurrentInvidiousInstanceUrl: 'https://invidious.example' } }
  const { handleSharedText: share, openSharedYoutubeLink: open } = await setUpApp({
    sharedYoutubeLink: state,
    store,
    loadSharedLinkParsers: async () => ({ extractSharedYoutubeLink, extractSharedMediaLink }),
    supportsYtDlp: ytDlp,
    openExternalMedia: url => externalMedia.push(url),
    showToast: toast => toasts.push(toast),
    handleYoutubeLink: url => opened.push(url),
    console: { error: (...args) => errors.push(args) },
    isVideoId,
  })
  return { state, opened, externalMedia, toasts, errors, share, open }
}

test('shared text finds yt-dlp media links and prefers YouTube links', () => {
  const reel = 'https://www.instagram.com/reel/abc123/?igsh=xyz'
  assert.equal(extractSharedMediaLink(`Watch this ${reel}`), reel)
  assert.equal(extractSharedMediaLink('vimeo.com/12345'), 'http://vimeo.com/12345')
  for (const text of [undefined, 'No link', `https://youtu.be/${id}`, 'https://invidious.example/watch?v=abcdefghijk', 'mailto:test@example.com']) {
    assert.equal(extractSharedMediaLink(text, 'https://invidious.example'), null, text)
  }
})

test('shared non-YouTube links open in the yt-dlp media view', async () => {
  const reel = 'https://www.instagram.com/reel/abc123/'
  const h = await shareHandler(async () => assert.fail('YouTube URL resolution must not run'))
  await h.share(`Shared reel ${reel}`)
  assert.deepEqual(h.externalMedia, [reel])
  assert.equal(h.state.value, null)
  assert.deepEqual(h.toasts, [])
})

test('YouTube links win over other shared links', async () => {
  const h = await shareHandler(async () => ({ urlType: 'video', videoId: id }))
  await h.share(`https://www.instagram.com/reel/abc123/ https://youtu.be/${id}`)
  assert.deepEqual(h.externalMedia, [])
  assert.equal(h.state.value.videoId, id)
})

test('builds without yt-dlp keep rejecting non-YouTube links', async () => {
  const h = await shareHandler(async () => null, { ytDlp: false })
  await h.share('https://www.instagram.com/reel/abc123/')
  assert.deepEqual(h.externalMedia, [])
  assert.equal(h.toasts[0].message, 'Share.No YouTube Link')
})

test('shares show actions before navigation and repeated shares reopen the dialog', async () => {
  const h = await shareHandler(async () => ({ urlType: 'video', videoId: id }))
  const url = `https://youtu.be/${id}?t=42&list=PL-test`
  await h.share(url)
  const firstId = h.state.value.id
  assert.equal(h.state.value.url, url)
  assert.deepEqual(h.opened, [])
  await h.share(url)
  assert.ok(h.state.value.id > firstId)
  h.open()
  assert.deepEqual(h.opened, [url])
  assert.equal(h.state.value, null)
})

test('latest share wins over an older asynchronous URL resolution', async () => {
  const { promise: first, resolve: resolveFirst } = Promise.withResolvers()
  const h = await shareHandler(async (_, url) => url.includes(id) ? first : { urlType: 'video', videoId: '12345678901' })
  const pending = h.share(`https://youtu.be/${id}`)
  await h.share('https://youtu.be/12345678901')
  resolveFirst({ urlType: 'video', videoId: id })
  await pending
  assert.equal(h.state.value.videoId, '12345678901')
})

test('invalid shared text and malformed video IDs show feedback without navigation', async () => {
  const h = await shareHandler(async () => ({ urlType: 'video', videoId: 'invalid' }))
  await h.share('No link')
  await h.share('https://youtube.com/watch?v=invalid')
  assert.equal(h.state.value, null)
  assert.equal(h.toasts.length, 2)
  assert.deepEqual(h.opened, [])
})

test('URL resolution failure clears an earlier share prompt and shows feedback', async () => {
  const error = new Error('URL resolution failed')
  const h = await shareHandler(async (_, url) => {
    if (url.includes('12345678901')) throw error
    return { urlType: 'video', videoId: id }
  })
  await h.share(`https://youtu.be/${id}`)
  assert.ok(h.state.value)
  await h.share('https://youtu.be/12345678901')
  assert.equal(h.state.value, null)
  assert.equal(h.toasts[0].message, 'Share.No YouTube Link')
  assert.equal(h.errors[0][1], error)
  assert.deepEqual(h.opened, [])
})

test('an older failed URL resolution cannot clear a newer prompt or show stale feedback', async () => {
  const { promise: first, reject: rejectFirst } = Promise.withResolvers()
  const h = await shareHandler(async (_, url) => url.includes(id) ? first : { urlType: 'video', videoId: '12345678901' })
  const pending = h.share(`https://youtu.be/${id}`)
  await h.share('https://youtu.be/12345678901')
  rejectFirst(new Error('Older URL resolution failed'))
  await pending
  assert.equal(h.state.value.videoId, '12345678901')
  assert.deepEqual(h.toasts, [])
})

async function videoActions({ backend = 'local', fallback = false, local, invidious, timeout = AbortSignal.timeout } = {}) {
  const controller = new AbortController()
  const calls = []
  const emitted = []
  const warnings = []
  const store = {
    getters: { getBackendPreference: backend, getBackendFallback: fallback },
    dispatch: async (...args) => calls.push(args),
    commit: (...args) => calls.push(args)
  }
  const [{ loadVideoMetadata }] = await loadModules([
    'src/renderer/helpers/videoMetadata.js',
    'src/renderer/helpers/api/fallback.js',
    'src/renderer/helpers/networkRecovery.js',
    'src/historyRepair.js',
    'src/sharedUtils.js',
    'src/apiBackends.js',
  ], {
    AbortSignal: { any: signals => AbortSignal.any(signals), timeout },
    getInvidiousHistoryMetadata: invidious ?? (async () => video),
    getLocalHistoryMetadata: local ?? (async () => ({ videoDetails: { videoId: id, title: video.title, author: video.author, channelId: video.authorId, lengthSeconds: '120' } })),
    process: { env: { SUPPORTS_LOCAL_API: 'true' } },
    showInvidiousFallbackToast: () => warnings.push('direct'),
    store,
  }, { shallow: true })
  const { bindings: { addVideo: add, failed } } = await mountComponent('src/renderer/components/SharedYoutubeLinkPrompt/SharedYoutubeLinkPrompt.vue', {
    props: { url: `https://youtu.be/${id}`, videoId: id, onClose: () => emitted.push('close') },
    stand: { console: { error() {} }, controller, loadVideoMetadata, store },
    load: { shallow: true },
  })
  return { add, calls, emitted, failed, controller, warnings }
}

test('local metadata queues the shared video without starting playback', async () => {
  const h = await videoActions()
  await h.add('queue')
  assert.equal(h.calls[0][0], 'addVideoToWatchQueue')
  assert.equal(h.calls[0][1].video.videoId, id)
  assert.equal(h.calls[0][1].video.title, video.title)
  assert.equal(h.calls[0][1].video.lengthSeconds, 120)
  assert.deepEqual(h.emitted, ['close'])
})

test('Invidious metadata opens the existing playlist picker', async () => {
  const h = await videoActions({ backend: 'invidious', local: () => assert.fail('Local API must not run') })
  await h.add('playlist')
  assert.equal(h.calls[0][0], 'showAddToPlaylistPromptForManyVideos')
  assert.equal(h.calls[0][1].videos[0].videoId, id)
  assert.equal(h.calls[0][1].videos[0].published, 100000)
  assert.deepEqual(h.emitted, ['close'])
})

test('metadata failure leaves the dialog available and honors backend fallback', async () => {
  const local = async () => { throw new Error('Unavailable') }
  const failed = await videoActions({ local })
  await failed.add('queue')
  assert.equal(failed.failed.value, true)
  assert.deepEqual(failed.calls, [])
  assert.deepEqual(failed.emitted, [])
  const fallback = await videoActions({ local, fallback: true })
  await fallback.add('queue')
  assert.equal(fallback.calls.length, 1)
})

test('Invidious failure uses local metadata for both actions only when fallback is enabled', async () => {
  for (const action of ['queue', 'playlist']) {
    for (const fallback of [false, true]) {
      let localLoads = 0
      const h = await videoActions({
        backend: 'invidious',
        fallback,
        invidious: async () => { throw new Error('Instance unavailable') },
        local: async () => {
          localLoads++
          return { videoDetails: { videoId: id, title: video.title, author: video.author, channelId: video.authorId, lengthSeconds: '120' } }
        }
      })
      await h.add(action)
      assert.equal(localLoads, fallback ? 1 : 0)
      assert.equal(h.warnings.length, fallback ? 1 : 0)
      assert.equal(h.failed.value, !fallback)
      assert.equal(h.calls.length, fallback ? 1 : 0)
      if (fallback) {
        const queuedVideo = action === 'queue' ? h.calls[0][1].video : h.calls[0][1].videos[0]
        assert.equal(queuedVideo.title, video.title)
        assert.equal(queuedVideo.lengthSeconds, 120)
        assert.deepEqual(h.emitted, ['close'])
      }
    }
  }
})

test('each fallback backend gets a fresh deadline after a preferred backend times out', async () => {
  for (const [backend, action] of [['local', 'queue'], ['invidious', 'playlist']]) {
    const deadlines = []
    const preferred = async (_, signal) => {
      deadlines[0].abort(new DOMException('Timed out', 'TimeoutError'))
      signal.throwIfAborted()
    }
    const alternate = async (_, signal) => {
      assert.equal(deadlines.length, 2)
      assert.equal(signal.aborted, false)
      return backend === 'local' ? video : { videoDetails: { videoId: id, title: video.title, lengthSeconds: '120' } }
    }
    const h = await videoActions({
      backend,
      fallback: true,
      local: backend === 'local' ? preferred : alternate,
      invidious: backend === 'invidious' ? preferred : alternate,
      timeout: duration => {
        assert.equal(duration, 20_000)
        const deadline = new AbortController()
        deadlines.push(deadline)
        return deadline.signal
      }
    })
    await h.add(action)
    assert.equal(h.failed.value, false)
    assert.equal(h.calls.length, 1)
    assert.equal(deadlines.length, 2)
  }
})

test('closing the prompt cancels the fallback and prevents its eventual result from being added', async () => {
  const h = await videoActions({
    backend: 'invidious',
    fallback: true,
    invidious: async () => { throw new Error('Preferred backend unavailable') },
    local: async (_, signal) => {
      h.controller.abort()
      assert.equal(signal.aborted, true)
      return { videoDetails: { videoId: id, title: video.title, lengthSeconds: '120' } }
    }
  })
  await h.add('queue')
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.emitted, [])
  assert.equal(h.failed.value, false)
})

test('closing during metadata loading prevents later actions and duplicate taps', async () => {
  const { promise: pending, resolve } = Promise.withResolvers()
  let loads = 0
  const h = await videoActions({ backend: 'invidious', invidious: async () => { loads++; return pending } })
  const first = h.add('queue')
  await h.add('queue')
  h.controller.abort()
  resolve(video)
  await first
  assert.equal(loads, 1)
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.emitted, [])
  assert.equal(h.failed.value, false)
})
