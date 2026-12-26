import assert from 'node:assert/strict'
import test from 'node:test'
import * as Vue from 'vue'
import { getVideoThumbnailFallbackUrl } from '../../src/renderer/helpers/videoThumbnail.js'
import { loadModules } from '../helpers/load-module.mjs'

async function mountAvatar(t, nativeResult, componentPath = 'FtChannelAvatar/FtChannelAvatar.vue', cachedSources = new Map(), attrs = {}, { isCapacitor = true, pickCandidate = srcset => srcset.split(', ')[0].split(' ')[0] } = {}) {
  const requests = []
  const instances = []
  const authorizations = []
  const loads = []
  const timers = new Map()
  const observers = []
  const settings = Vue.reactive({ getUseDataSaverThumbnails: false })
  class IntersectionObserver {
    constructor(callback) { this.callback = callback; observers.push(this) }
    observe(image) { this.image = image }
    disconnect() { this.disconnected = true }
  }
  const FtIcon = { render: () => Vue.h('fallback') }
  const paths = [...new Set(['FtRetryImage.vue', componentPath])].map(path => `src/renderer/components/${path}`)
  const icons = { getIconSvgTemplate: () => null, resolveIconifyId: () => 'test:icon', normalizeIcon: () => null, currentIconPack: Vue.ref('material') }
  const tabs = { getTabAvatarUrl: tab => tab.avatarUrl, getTabPageIcon: () => null, getTabVideoThumbnailUrl: () => null, getCapacitorTabPreview: () => null }
  const components = await loadModules(paths, {
    process: { env: { IS_CAPACITOR: isCapacitor } },
    store: { getters: settings },
    // One observer per wait, like the shared helper's first sighting.
    observeFirstVisible: (element, callback) => {
      const observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return
        observer.disconnect()
        callback()
      })
      observer.observe(element)
      return () => observer.disconnect()
    },
    FtIcon,
    thumbnailPlaceholder: 'placeholder.svg',
    setTimeout: (callback, delay) => {
      const id = {}
      const fire = () => { timers.delete(id); return callback() }
      fire.delay = delay
      timers.set(id, fire)
      return id
    },
    clearTimeout: id => timers.delete(id),
    ...icons,
    ...tabs,
  }, {
    templates: true,
    optional: Object.keys({ ...icons, ...tabs }),
    modules: {
      'src/renderer/helpers/api/capacitor-http.js': {
        fetchCapacitorAvatarDataUrl: async (src, instance, authorization) => {
          requests.push(src)
          instances.push(instance)
          authorizations.push(authorization)
          return typeof nativeResult === 'function' ? nativeResult() : nativeResult
        },
      },
    },
  })
  const Avatar = components.at(-1).default
  const renderer = Vue.createRenderer({
    createElement: tag => ({
      tag,
      props: {},
      children: [],
      dispatchEvent(event) {
        Object.defineProperties(event, { target: { value: this }, currentTarget: { value: this } })
        this.props[event.type === 'error' ? 'onError' : 'onLoad']?.(event)
      }
    }),
    createComment: () => ({ tag: 'comment' }),
    createText: text => ({ tag: 'text', text }),
    setElementText() {},
    setText() {},
    patchProp: (node, key, previous, value) => {
      node.props[key] = value
      if (key === 'loading') node.loading = value
      if (key === 'srcset') node.srcset = value ?? ''
      if (node.tag === 'img' && key === 'src') {
        // Natural sizes of srcset candidates are scaled by their density.
        node.currentSrc = node.srcset ? pickCandidate(node.srcset) : value
        const size = cachedSources.get(node.currentSrc)
        node.complete = !!size
        node.naturalWidth = size?.[0] ?? 0
        node.naturalHeight = size?.[1] ?? 0
      }
    },
    insert(node, parent, anchor) {
      node.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(node)
      else parent.children.splice(index, 0, node)
    },
    remove(node) { node.parent.children.splice(node.parent.children.indexOf(node), 1) },
    parentNode: node => node.parent,
    nextSibling: node => node.parent.children[node.parent.children.indexOf(node) + 1] ?? null
  })
  const thumbnail = Vue.ref('https://yt3.ggpht.com/avatar')
  const root = { children: [] }
  const app = renderer.createApp({
    render: () => Vue.h(Avatar, componentPath === 'FtRetryImage.vue'
      ? { ...attrs, src: thumbnail.value, onLoad: event => loads.push({ type: event.type, target: event.target, currentTarget: event.currentTarget }) }
      : componentPath === 'FtIcon/FtIcon.vue'
        ? { icon: { type: 'image', value: thumbnail.value } }
        : componentPath.startsWith('TabBar/')
          ? { tab: { id: 'channel-tab', avatarUrl: thumbnail.value, title: 'Channel' } }
          : { thumbnail: thumbnail.value })
  })
  app.mount(root)
  t.after(() => app.unmount())
  const find = (tag, node = root) => node.tag === tag ? node : node.children?.map(child => find(tag, child)).find(Boolean)
  return { requests, instances, authorizations, loads, timers, observers, thumbnail, settings, find, unmount: () => app.unmount() }
}

async function fail(image) {
  for (const handler of [image.props.onError].flat()) await handler({ type: 'error' })
  await Vue.nextTick()
}

test('cached avatars are visible on mount and when switching back to a cached source before load events', async t => {
  const src = 'https://yt3.ggpht.com/avatar'
  const f = await mountAvatar(t, null, 'FtChannelAvatar/FtChannelAvatar.vue', new Map([[src, [48, 48]]]))
  await Vue.nextTick()
  assert.ok(!f.find('fallback'), 'a complete cached image needs no placeholder')
  assert.notEqual(f.find('img').props.style?.visibility, 'hidden')
  f.thumbnail.value = 'https://yt3.ggpht.com/uncached-avatar'
  await Vue.nextTick()
  assert.ok(f.find('fallback'), 'a pending source still needs its placeholder')
  f.thumbnail.value = src
  await Vue.nextTick()
  assert.ok(!f.find('fallback'))
  assert.notEqual(f.find('img').props.style?.visibility, 'hidden')
})

test('cached custom image icons are visible immediately when their source changes', async t => {
  const src = 'data:image/png;base64,AAAA'
  const f = await mountAvatar(t, null, 'FtIcon/FtIcon.vue', new Map([[src, [24, 24]]]))
  f.thumbnail.value = src
  await Vue.nextTick()
  assert.ok(!f.find('fallback'), 'cached custom images need no placeholder')
  assert.equal(f.find('img').props.style.visibility, 'visible')
})

test('cached missing-resolution thumbnails still fall back and reveal an already cached smaller image', async t => {
  const src = 'https://i.ytimg.com/vi/cached/maxresdefault.jpg'
  const fallback = getVideoThumbnailFallbackUrl(src)
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map([[src, [120, 90]], [fallback, [640, 480]]]))
  f.thumbnail.value = src
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, fallback)
  assert.notEqual(f.find('img').props.style?.visibility, 'hidden')
  assert.equal(f.loads.length, 1)
  assert.equal(f.loads[0].type, 'load')
  assert.ok(Vue.toRaw(f.loads[0].currentTarget) === f.find('img'), 'cached load events retain the image for consumers')
})

test('a missing full-resolution srcset candidate falls back to the next plain resolution', async t => {
  const src = 'https://i.ytimg.com/vi/srcset/maxresdefault.jpg'
  const fallback = getVideoThumbnailFallbackUrl(src)
  // A 120x90 placeholder chosen as the 1280w candidate of a 320px slot.
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map([[src, [30, 23]], [fallback, [640, 480]]]), { sizes: '320px' }, {
    pickCandidate: srcset => srcset.split(', ')[1].split(' ')[0]
  })
  f.thumbnail.value = src
  await Vue.nextTick()
  const image = f.find('img')
  assert.equal(image.props.src, fallback)
  assert.equal(image.props.srcset, undefined, 'the 4:3 fallbacks are no srcset candidates')
  assert.equal(f.loads.length, 1)
})

test('a missing full-resolution candidate chosen after a resize still falls back', async t => {
  const src = 'https://i.ytimg.com/vi/srcset/maxresdefault.jpg'
  const medium = 'https://i.ytimg.com/vi/srcset/mqdefault.jpg'
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map([[medium, [320, 180]]]), { sizes: '320px' })
  f.thumbnail.value = src
  await Vue.nextTick()
  const image = f.find('img')
  assert.equal(f.loads.length, 1)
  // A larger slot or UI Scale picks the 1280w candidate, which is YouTube's 120x90 placeholder.
  Object.assign(image, { currentSrc: src, naturalWidth: 30, naturalHeight: 23 })
  image.props.onLoad({ target: image })
  await Vue.nextTick()
  assert.equal(image.props.src, getVideoThumbnailFallbackUrl(src))
  assert.equal(image.props.srcset, undefined)
})

test('small slots keep the medium-resolution srcset candidate', async t => {
  const src = 'https://invidious.test/vi/srcset/maxresdefault.jpg?host=i.ytimg.com'
  const medium = 'https://invidious.test/vi/srcset/mqdefault.jpg?host=i.ytimg.com'
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map([[medium, [35, 20]]]), { sizes: '35px' })
  f.thumbnail.value = src
  await Vue.nextTick()
  const image = f.find('img')
  assert.equal(image.props.srcset, `${medium} 320w, ${src} 1280w`)
  assert.equal(image.props.sizes, '35px')
  assert.equal(image.props.src, src)
  assert.equal(f.loads.length, 1)
})

test('undecodable embedded images keep their placeholder without an invalid HTTP retry', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue')
  for (const source of ['data:image/png;base64,AAAA', 'blob:https://localhost/invalid']) {
    f.thumbnail.value = source
    await Vue.nextTick()
    await fail(f.find('img'))
    assert.equal(f.find('img').props.src, source)
    assert.equal(f.find('img').props.style?.visibility, 'hidden')
    assert.equal(f.timers.size, 0)
    assert.equal(f.requests.length, 0)
  }
})

test('data saver changes loaded thumbnail sources and resets resolution fallbacks', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue')
  f.thumbnail.value = 'https://invidious.test/vi/video/maxresdefault.jpg?cache=1'
  await Vue.nextTick()
  f.settings.getUseDataSaverThumbnails = true
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, 'https://invidious.test/vi/video/mqdefault.jpg?cache=1')
  f.settings.getUseDataSaverThumbnails = false
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, f.thumbnail.value)
  await fail(f.find('img'))
  assert.equal(f.find('img').props.src, 'https://invidious.test/vi/video/sddefault.jpg?cache=1')
  f.settings.getUseDataSaverThumbnails = true
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, 'https://invidious.test/vi/video/mqdefault.jpg?cache=1')
  assert.equal(f.timers.size, 1)
  assert.equal([...f.timers.values()][0].delay, 10_000)
})

test('channel avatars keep their placeholder until the native HTTP image loads', async t => {
  const f = await mountAvatar(t, 'data:image/png;base64,AA==')
  await fail(f.find('img'))
  assert.deepEqual(f.requests, ['https://yt3.ggpht.com/avatar'])
  assert.equal(f.find('img')?.props.src, 'data:image/png;base64,AA==')
  assert.ok(f.find('fallback'), 'keep the placeholder until the recovered image decodes')
  f.find('img').props.onLoad({ target: { naturalWidth: 48, naturalHeight: 48 } })
  await Vue.nextTick()
  assert.equal(f.find('fallback'), undefined)
})

test('retry images pass the selected Invidious instance to native recovery', async t => {
  const f = await mountAvatar(t, 'data:image/png;base64,AA==', 'FtRetryImage.vue')
  f.settings.getCurrentInvidiousInstanceUrl = 'https://invidious.test'
  f.settings.getCurrentInvidiousInstanceAuthorization = 'Basic dXNlcjpwYXNzd29yZA=='
  f.thumbnail.value = 'https://invidious.test/ggpht/banner'
  await Vue.nextTick()
  await fail(f.find('img'))
  assert.deepEqual(f.requests, ['https://invidious.test/ggpht/banner'])
  assert.deepEqual(f.instances, ['https://invidious.test'])
  assert.deepEqual(f.authorizations, ['Basic dXNlcjpwYXNzd29yZA=='])
  assert.equal(f.find('img').props.src, 'data:image/png;base64,AA==')
})

test('timed-out Capacitor avatars recover through native HTTP before a browser retry', async t => {
  const f = await mountAvatar(t, 'data:image/png;base64,AA==', 'FtRetryImage.vue', new Map(), { fallbackIcon: ['fas', 'circle-user'] })
  const [deadline] = f.timers.values()
  await deadline()
  await Vue.nextTick()
  assert.deepEqual(f.requests, ['https://yt3.ggpht.com/avatar'])
  assert.equal(f.find('img').props.src, 'data:image/png;base64,AA==')
  assert.equal(f.timers.size, 0, 'a successful native response needs no browser retry')
  assert.ok(f.find('fallback'), 'wait for the native image to decode')
  f.find('img').props.onLoad({ target: { naturalWidth: 48, naturalHeight: 48 } })
  await Vue.nextTick()
  assert.equal(f.find('fallback'), undefined)
})

test('failed native timeout recovery still gets one delayed browser retry', async t => {
  const f = await mountAvatar(t, () => { throw new TypeError('Native request failed') }, 'FtRetryImage.vue')
  const [deadline] = f.timers.values()
  await deadline()
  await Vue.nextTick()
  assert.equal(f.requests.length, 1)
  const [retry] = f.timers.values()
  assert.equal(retry.delay, 3000)
  retry()
  await Vue.nextTick()
  assert.match(f.find('img').props.src, /opentubex_retry=/)
  await fail(f.find('img'))
  assert.equal(f.requests.length, 1)
  assert.equal(f.timers.size, 0)
})

for (const isCapacitor of [false, true]) {
  test(`a stalled browser retry emits terminal failure (Capacitor: ${isCapacitor})`, async t => {
    let errors = 0
    const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map(), { onError: () => { errors++ } }, { isCapacitor })
    await [...f.timers.values()].find(timer => timer.delay === 10_000)()
    await Vue.nextTick()
    const retry = [...f.timers.values()].find(timer => timer.delay === 3000)
    retry()
    await Vue.nextTick()
    const deadline = [...f.timers.values()].find(timer => timer.delay === 10_000)
    assert.ok(deadline, 'the retried request needs its own loading deadline')
    await deadline()
    await Vue.nextTick()
    assert.equal(errors, 1)
    assert.equal(f.timers.size, 0, 'terminal failure must stop recovery timers')
    f.find('img').props.onLoad({ target: { naturalWidth: 640, naturalHeight: 360 } })
    await Vue.nextTick()
    assert.equal(f.loads.length, 1, 'callers that retain the image can still accept a late success')
  })
}

test('a never-settling native recovery cannot block the delayed browser retry', async t => {
  const f = await mountAvatar(t, () => new Promise(() => {}), 'FtRetryImage.vue')
  const [deadline] = f.timers.values()
  const recovery = deadline()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.requests.length, 1)
  const [nativeDeadline] = f.timers.values()
  assert.equal(nativeDeadline.delay, 6000)
  nativeDeadline()
  await recovery
  const [retry] = f.timers.values()
  assert.ok(retry, 'the browser retry must follow the overall native deadline')
  assert.equal(retry.delay, 3000)
  retry()
  await Vue.nextTick()
  assert.match(f.find('img').props.src, /opentubex_retry=/)
  await fail(f.find('img'))
  assert.equal(f.timers.size, 0)
  assert.equal(f.requests.length, 1)
})

test('delayed native success survives a browser fallback that would fail immediately', async t => {
  let finishNative
  let errors = 0
  const f = await mountAvatar(t, () => new Promise(resolve => { finishNative = resolve }), 'FtRetryImage.vue', new Map(), {
    onError: () => { errors++; f.unmount() }
  })
  const [deadline] = f.timers.values()
  const recovery = deadline()
  await new Promise(resolve => setImmediate(resolve))
  // A connected native response can take longer than the browser retry delay.
  for (const timer of [...f.timers.values()]) if (timer.delay <= 3000) timer()
  await Vue.nextTick()
  if (f.find('img').props.src.includes('opentubex_retry=')) await fail(f.find('img'))
  finishNative('data:image/png;base64,AA==')
  await recovery
  await Vue.nextTick()
  assert.equal(errors, 0, 'do not let a browser error remove the pending native image')
  assert.equal(f.find('img').props.src, 'data:image/png;base64,AA==')
  assert.equal(f.timers.size, 0)
})

for (const action of ['load', 'replace', 'unmount']) {
  test(`native timeout recovery ignores a stale result after ${action}`, async t => {
    let finishNative
    const f = await mountAvatar(t, () => new Promise(resolve => { finishNative = resolve }), 'FtRetryImage.vue')
    const image = f.find('img')
    const [deadline] = f.timers.values()
    const recovery = deadline()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(f.requests.length, 1)
    if (action === 'load') image.props.onLoad({ target: { naturalWidth: 48, naturalHeight: 48 } })
    else if (action === 'replace') f.thumbnail.value = 'https://yt3.ggpht.com/replacement'
    else f.unmount()
    await Vue.nextTick()
    finishNative('data:image/png;base64,AA==')
    await recovery
    await Vue.nextTick()
    assert.equal(image.props.src, action === 'replace' ? f.thumbnail.value : 'https://yt3.ggpht.com/avatar')
    assert.equal(f.timers.size, action === 'replace' ? 1 : 0)
  })
}

test('video thumbnails fall back in resolution order on errors and loaded placeholders', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue')
  f.thumbnail.value = 'https://invidious.test/vi/video/maxresdefault.jpg?cache=1'
  await Vue.nextTick()
  await fail(f.find('img'))
  assert.equal(f.find('img').props.src, 'https://invidious.test/vi/video/sddefault.jpg?cache=1')
  f.find('img').props.onLoad({ target: { naturalWidth: 120, naturalHeight: 90 } })
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, 'https://invidious.test/vi/video/hqdefault.jpg?cache=1')
  f.find('img').props.onLoad({ target: { naturalWidth: 480, naturalHeight: 360 } })
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, 'https://invidious.test/vi/video/hqdefault.jpg?cache=1')
  await fail(f.find('img'))
  assert.equal(f.find('img').props.src, 'https://invidious.test/vi/video/mqdefault.jpg?cache=1')
  assert.equal(f.requests.length, 0)
  assert.equal(f.timers.size, 1, 'the remaining resolution fallback gets its own loading deadline')
  assert.equal([...f.timers.values()][0].delay, 10_000)
  f.thumbnail.value = 'https://i.ytimg.com/vi/other/maxresdefault.jpg'
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, f.thumbnail.value)
  f.find('img').props.onLoad({ target: { naturalWidth: 1280, naturalHeight: 720 } })
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, f.thumbnail.value)
})

test('channel avatars remove the failed image after the delayed retry and reset for a new URL', async t => {
  const f = await mountAvatar(t, null)
  await fail(f.find('img'))
  assert.ok(f.find('img'), 'keep the image mounted while retrying')
  assert.equal(f.timers.size, 1)
  for (const callback of f.timers.values()) callback()
  await Vue.nextTick()
  assert.match(f.find('img').props.src, /opentubex_retry=/)
  await fail(f.find('img'))
  assert.ok(f.find('fallback'))
  f.thumbnail.value = 'https://yt3.ggpht.com/other-avatar'
  await Vue.nextTick()
  assert.equal(f.find('img').props.src, f.thumbnail.value)
})

for (const originalState of ['loading', 'timed out', 'failed']) {
  test(`resolution fallbacks get their own deadline after the original request ${originalState}`, async t => {
    const f = await mountAvatar(t, null, 'FtRetryImage.vue')
    f.thumbnail.value = 'https://i.ytimg.com/vi/video/maxresdefault.jpg'
    await Vue.nextTick()
    const [originalDeadline] = f.timers.values()
    if (originalState === 'timed out') await originalDeadline()
    if (originalState === 'failed') await fail(f.find('img'))
    else f.find('img').props.onLoad({ target: { naturalWidth: 120, naturalHeight: 90 } })
    await Vue.nextTick()
    assert.equal(f.find('img').props.src, 'https://i.ytimg.com/vi/video/sddefault.jpg')
    const [fallbackDeadline] = f.timers.values()
    assert.equal(f.timers.size, 1, 'cancel the old deadline and any queued retry')
    assert.ok(fallbackDeadline && fallbackDeadline !== originalDeadline, 'the smaller source needs a fresh deadline')
    assert.equal(fallbackDeadline.delay, 10_000)
    const placeholder = f.find('img').parent.children.find(node => node.props?.class?.includes('retryImagePlaceholder'))
    assert.equal(/ft-shimmer/.test(placeholder.props.class), originalState === 'loading', 'a fallback must not restart a stopped skeleton')
    await fallbackDeadline()
    await Vue.nextTick()
    const [retry] = f.timers.values()
    assert.equal(retry.delay, 3000)
    retry()
    await Vue.nextTick()
    assert.match(f.find('img').props.src, /\/sddefault\.jpg\?opentubex_retry=/)
    f.find('img').props.onLoad({ target: { naturalWidth: 640, naturalHeight: 480 } })
    await Vue.nextTick()
    assert.equal(f.timers.size, 0)
  })
}

test('duplicate errors during the retry delay do not remove the avatar or start another request', async t => {
  const f = await mountAvatar(t, null)
  await fail(f.find('img'))
  await fail(f.find('img'))
  assert.ok(f.find('img'))
  assert.equal(f.requests.length, 1)
  assert.equal(f.timers.size, 1)
})

test('an undecodable native image falls back without retrying indefinitely', async t => {
  const f = await mountAvatar(t, 'data:image/png;base64,AA==')
  await fail(f.find('img'))
  await fail(f.find('img'))
  assert.ok(f.find('fallback'))
  assert.equal(f.requests.length, 1)
  assert.equal(f.timers.size, 0)
})

test('unexpected native recovery errors still allow the delayed retry and terminal fallback', async t => {
  const f = await mountAvatar(t, () => { throw new TypeError('Invalid response headers') })
  await fail(f.find('img'))
  assert.ok(f.find('img'))
  assert.equal(f.timers.size, 1)
  await fail(f.find('img'))
  assert.ok(f.find('img'), 'ignore duplicate errors while the retry is pending')
  for (const callback of f.timers.values()) callback()
  await Vue.nextTick()
  assert.match(f.find('img').props.src, /opentubex_retry=/)
  await fail(f.find('img'))
  assert.ok(f.find('fallback'))
})

test('completed failed images leave the skeleton even when their error event was missed', async t => {
  const src = 'https://yt3.ggpht.com/avatar'
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map([[src, [0, 0]]]))
  await Vue.nextTick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.requests.length, 1, 'an already-failed source must enter recovery')
  for (const callback of f.timers.values()) callback()
  await Vue.nextTick()
  await fail(f.find('img'))
  const placeholder = f.find('img').parent.children.find(node => node.props?.class?.includes('retryImagePlaceholder'))
  assert.doesNotMatch(placeholder.props.class, /ft-shimmer/)
})

test('stalled remote avatars retry once after the loading deadline and a short grace period', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map(), { fallbackIcon: ['fas', 'circle-user'] }, { isCapacitor: false })
  const image = f.find('img')
  const skeletonDeadline = [...f.timers.values()].find(callback => callback.delay === 10_000)
  await skeletonDeadline()
  await Vue.nextTick()
  assert.equal(image.props.src, 'https://yt3.ggpht.com/avatar', 'keep a slow request alive after its shimmer stops')
  const requestDeadline = [...f.timers.values()].find(callback => callback.delay === 3000)
  assert.ok(requestDeadline, 'a stalled request must recover without reloading the video')
  requestDeadline()
  await Vue.nextTick()
  assert.match(image.props.src, /^https:\/\/yt3\.ggpht\.com\/avatar\?opentubex_retry=\d+$/)
  assert.equal(f.requests.length, 0, 'a timeout should retry the browser request')
  await fail(image)
  assert.equal(f.timers.size, 0, 'the retry must remain bounded')
  image.props.onLoad({ target: { naturalWidth: 48, naturalHeight: 48 } })
  await Vue.nextTick()
  assert.equal(f.find('fallback'), undefined)
})

test('stalled protocol-relative avatars retry over HTTPS', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue')
  f.thumbnail.value = '//yt3.ggpht.com/avatar'
  await Vue.nextTick()
  const [deadline] = f.timers.values()
  await deadline()
  await Vue.nextTick()
  const [retry] = f.timers.values()
  assert.ok(retry, 'a stalled protocol-relative remote source must queue a retry')
  assert.equal(retry.delay, 3000)
  assert.equal(f.find('img').props.src, 'https://yt3.ggpht.com/avatar')
  retry()
  await Vue.nextTick()
  assert.match(f.find('img').props.src, /^https:\/\/yt3\.ggpht\.com\/avatar\?opentubex_retry=\d+$/)
})

test('source replacements and unmounting cancel pending timeout retries', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue')
  const [deadline] = f.timers.values()
  await deadline()
  await Vue.nextTick()
  const oldTimers = [...f.timers.values()]
  assert.equal(oldTimers[0].delay, 3000)
  f.thumbnail.value = 'https://yt3.ggpht.com/replacement-avatar'
  await Vue.nextTick()
  assert.equal(f.timers.size, 1)
  assert.ok([...f.timers.values()].every(timer => !oldTimers.includes(timer)), 'the old source must not keep any deadline')
  const [newDeadline] = f.timers.values()
  await newDeadline()
  await Vue.nextTick()
  assert.equal([...f.timers.values()][0].delay, 3000)
  f.unmount()
  assert.equal(f.timers.size, 0)
})

test('an error during the timeout grace period does not queue a second retry', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue')
  const [deadline] = f.timers.values()
  await deadline()
  await Vue.nextTick()
  const [retry] = f.timers.values()
  await fail(f.find('img'))
  assert.equal(f.requests.length, 1, 'do not repeat native recovery during the retry delay')
  assert.deepEqual([...f.timers.values()], [retry])
  retry()
  await Vue.nextTick()
  assert.match(f.find('img').props.src, /opentubex_retry=/)
  await fail(f.find('img'))
  assert.equal(f.timers.size, 0)
})

test('pending embedded images never receive an HTTP timeout retry', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue')
  for (const src of ['data:image/png;base64,AAAA', 'blob:https://localhost/pending']) {
    f.thumbnail.value = src
    await Vue.nextTick()
    assert.equal(f.timers.size, 1)
    const [deadline] = f.timers.values()
    assert.equal(deadline.delay, 10_000)
    await deadline()
    await Vue.nextTick()
    assert.equal(f.timers.size, 0)
    assert.equal(f.find('img').props.src, src)
    assert.equal(f.requests.length, 0)
  }
})

test('a tab avatar stays until the next one of its page loads, fails or stalls, but not on another page', async t => {
  const page = Vue.ref('tab:/watch/first')
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map(), { fallbackIcon: ['fas', 'display'], get subject() { return page.value } }, { isCapacitor: false })
  const image = f.find('img')
  const load = async () => {
    image.props.onLoad({ target: { naturalWidth: 48, naturalHeight: 48 } })
    await Vue.nextTick()
  }
  const replace = async name => {
    f.thumbnail.value = `https://yt3.ggpht.com/${name}`
    await Vue.nextTick()
    assert.equal(image.props.src, f.thumbnail.value)
  }
  const isShown = () => !f.find('fallback') && image.props.style?.visibility !== 'hidden'

  assert.equal(isShown(), false, 'the first avatar has nothing to stand in for it')
  await load()
  await replace('larger')
  assert.equal(isShown(), true)
  await load()
  assert.equal(isShown(), true)

  await replace('broken')
  assert.equal(isShown(), true)
  await fail(image)
  assert.equal(isShown(), false, 'a failed avatar gives way to the page icon')

  await replace('working')
  assert.equal(isShown(), false, 'nothing is left to stand in after a failure')
  await load()
  await replace('stalled')
  assert.equal(isShown(), true)
  await [...f.timers.values()].find(timer => timer.delay === 10_000)()
  await Vue.nextTick()
  assert.equal(isShown(), false, 'a stalled avatar gives way to the page icon')

  await replace('current')
  await load()
  // The route changes before the main process clears the avatar.
  page.value = 'tab:/watch/second'
  await Vue.nextTick()
  assert.equal(isShown(), true)
  await replace('other-channel')
  assert.equal(isShown(), false, 'another page must not show the avatar of the last one')

  await load()
  await replace('unfinished')
  assert.equal(isShown(), true)
  page.value = 'tab:/watch/third'
  await Vue.nextTick()
  assert.equal(isShown(), false, 'the retained avatar must not outlive its page')
})

test('lazy images retain their skeleton until visible and get a bounded loading deadline', async t => {
  const f = await mountAvatar(t, null, 'FtRetryImage.vue', new Map(), { loading: 'lazy' })
  const placeholder = () => f.find('img').parent.children.find(node => node.props?.class?.includes('retryImagePlaceholder'))
  assert.equal(f.timers.size, 0, 'offscreen lazy images must not start their deadline on mount')
  assert.match(placeholder().props.class, /ft-shimmer/)
  assert.equal(f.observers.length, 1)
  f.observers[0].callback([{ isIntersecting: false }])
  assert.equal(f.timers.size, 0)
  f.observers[0].callback([{ isIntersecting: true }])
  const deadline = [...f.timers.values()][0]
  assert.equal(deadline.delay, 10_000)
  assert.equal(f.observers[0].disconnected, true, 'one sighting is enough, so the observer must not outlive it')
  await deadline()
  await Vue.nextTick()
  assert.doesNotMatch(placeholder().props.class, /ft-shimmer/)
  assert.equal(f.observers.length, 1, 'updates of a seen image must not observe it again')
  f.thumbnail.value = 'https://images.test/replaced-lazy-thumbnail'
  await Vue.nextTick()
  assert.equal(f.timers.size, 0)
  assert.match(placeholder().props.class, /ft-shimmer/)
  assert.equal(f.observers.length, 2, 'a replaced source waits for its own sighting before its deadline')
  f.observers[1].callback([{ isIntersecting: true }])
  assert.equal(f.timers.size, 1)
  assert.equal(f.observers[1].disconnected, true)
  f.find('img').props.onLoad({ target: { naturalWidth: 640, naturalHeight: 360 } })
  await Vue.nextTick()
  assert.equal(placeholder(), undefined)
  assert.equal(f.timers.size, 0)
  f.unmount()
})
