import assert from 'node:assert/strict'
import test from 'node:test'
import * as Vue from 'vue'
import { loadModule } from '../helpers/load-module.mjs'

import { vFirstVisible } from '../../src/renderer/helpers/firstVisible.js'

const observers = []
// Each list mounts after the previous one released its shared observer, so
// every test starts counting the observers it creates from zero.
test.beforeEach(() => { observers.length = 0 })
globalThis.IntersectionObserver = class {
  constructor(callback) {
    this.callback = callback
    this.observed = new Set()
    observers.push(this)
  }

  observe(element) { this.observed.add(element) }
  unobserve(element) { this.observed.delete(element) }
  disconnect() { this.observed.clear() }
}

async function loadList(path, stand) {
  const { default: component } = await loadModule(`src/renderer/components/${path}`, { vFirstVisible, ...stand }, { shallow: true, templates: true })
  return component
}

function mountList(Component, props) {
  const renderer = Vue.createRenderer({
    createElement: tag => ({ tag, props: {}, children: [] }),
    createComment: () => ({ tag: 'comment', children: [] }),
    createText: text => ({ tag: 'text', text, children: [] }),
    setElementText() {},
    setText() {},
    patchProp: (node, key, _previous, value) => { node.props[key] = value },
    insert(node, parent, anchor) {
      node.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(node)
      else parent.children.splice(index, 0, node)
    },
    remove(node) { node.parent.children.splice(node.parent.children.indexOf(node), 1) },
    parentNode: node => node.parent,
    nextSibling: node => node.parent.children[node.parent.children.indexOf(node) + 1] ?? null,
  })
  const app = renderer.createApp({
    render: () => Vue.h('div', Array.from({ length: 500 }, (_, index) => Vue.h(Component, { key: index, ...props(index) }))),
  })
  app.mount({ children: [] })
  return app
}

// Unblocked items render their slot without a wrapper.
const blockedItemStub = { inheritAttrs: false, setup: (_props, { slots }) => () => slots.default?.() }

function videoStub(mounted) {
  return { props: ['data'], setup: props => { mounted.push(props.data.videoId); return () => Vue.h('video') } }
}

test('500 lazy video rows share one IntersectionObserver and mount on their first sighting', async () => {
  const mounted = []
  const Lazy = await loadList('FtListVideoLazy.vue', {
    FtBlockedItem: blockedItemStub,
    FtListVideo: videoStub(mounted),
  })
  const app = mountList(Lazy, index => ({ data: { videoId: `video-${index}` }, appearance: 'result' }))

  assert.equal(observers.length, 1)
  const [observer] = observers
  assert.equal(observer.observed.size, 500)
  const rows = [...observer.observed]
  observer.callback([{ target: rows[3], isIntersecting: true }, { target: rows[4], isIntersecting: false }])
  await Vue.nextTick()
  assert.deepEqual(mounted, ['video-3'])
  assert.equal(observer.observed.size, 499)

  app.unmount()
  assert.equal(observer.observed.size, 0)
})

test('Electron list cards wait for their first sighting on the shared observer', async () => {
  const mounted = []
  const windowed = []
  const Wrapper = await loadList('FtListLazyWrapper/FtListLazyWrapper.vue', {
    process: { env: { IS_ELECTRON: true, IS_NATIVE: true } },
    store: {
      getters: {
        getHideLiveStreams: false,
        getHideUpcomingPremieres: false,
        getActiveChannelsHiddenNames: new Set(),
        getAiSlopBlockedChannels: new Set(),
        getActiveForbiddenTitles: [],
      },
    },
    observeWindowedListItem: element => { windowed.push(element); return { dispose() {}, refresh() {} } },
    FtListVideo: videoStub(mounted),
  })
  const app = mountList(Wrapper, index => ({ data: { type: 'video', videoId: `video-${index}` }, appearance: 'result', firstScreen: false }))

  assert.equal(observers.length, 1)
  const [observer] = observers
  assert.equal(observer.observed.size, 500)
  const rows = [...observer.observed]
  observer.callback([{ target: rows[7], isIntersecting: true }])
  await Vue.nextTick()
  assert.deepEqual(mounted, ['video-7'])
  assert.equal(windowed.length, 1, 'the windowing observer takes over once the card is visible')
  assert.equal(Vue.toRaw(windowed[0]), rows[7])
  assert.equal(observer.observed.size, 499)

  app.unmount()
  assert.equal(observer.observed.size, 0)
})
