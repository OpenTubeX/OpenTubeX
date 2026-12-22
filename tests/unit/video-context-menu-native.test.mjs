import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { getYoutubeVideoShareUrl } from '../../src/renderer/helpers/share.js'

const source = await readFile(new URL('../../src/renderer/components/FtListVideo/FtListVideo.vue', import.meta.url), 'utf8')
const start = source.indexOf('function openVideoContextMenu(event) {')
const handler = source.slice(start, source.indexOf('\nfunction handleTileKeydown', start))
const browserMenuHelper = (await readFile(new URL('../../src/renderer/helpers/browserContextMenu.js', import.meta.url), 'utf8'))
  .replace(/^export /gm, '')

/**
 * @param {{ media?: false | 'img' | 'video', secure?: boolean, shift?: boolean } & Record<string, boolean>} [options]
 */
function openMenu ({ electron = false, capacitor = false, media = false, secure = true, shift = false, selected = false, unrelatedSelection = false, touch = false } = {}) {
  const dispatched = []
  const listeners = []
  const mobileMenus = []
  const haptics = []
  class Element {}
  const target = Object.assign(new Element(), {
    closest: selector => selector === media ? target : null,
    getBoundingClientRect: () => ({ left: 10, bottom: 30 })
  })
  const selection = {
    isCollapsed: !selected && !unrelatedSelection,
    containsNode: node => selected && node === target
  }
  const event = {
    target,
    type: touch ? 'pointerdown' : 'contextmenu',
    shiftKey: shift,
    pointerType: touch ? 'touch' : 'mouse',
    clientX: 20,
    clientY: 40,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault () { this.defaultPrevented = true },
    stopPropagation () { this.propagationStopped = true }
  }
  const context = {
    process: { env: { IS_ELECTRON: electron, IS_CAPACITOR: capacitor } },
    Element,
    window: {
      isSecureContext: secure,
      getSelection: () => selection,
      dispatchEvent: event => dispatched.push(event)
    },
    document: { addEventListener: type => listeners.push(type) },
    CustomEvent: class {
      constructor (type, options) { this.type = type; this.detail = options.detail }
    },
    cancelMenuHold () {},
    cancelThumbnailSwipe () {},
    suppressMenuHoldClick () {},
    resetMenuHold () {},
    displayTitle: { value: 'Test video' },
    videoMenuOptions: { value: [{ label: 'Play Next', value: 'playNext', icon: ['fas', 'forward-step'] }] },
    mobileThumbnailActions: { value: [] },
    openMobileContextActions: menu => mobileMenus.push(menu),
    lightHaptic: () => { if (capacitor) haptics.push('impact') },
    videoContextMenuItems: { value: [{ label: 'Play Next', icon: ['fas', 'forward-step'], quickAction: true }] },
    sheetVideoContextMenuItems: { value: [{ label: 'Play Next', icon: ['fas', 'forward-step'], quickAction: true }] },
    event
  }
  vm.runInNewContext(`${browserMenuHelper}\n${handler}\nopenVideoContextMenu(event)`, context)
  return { event, dispatched, listeners, mobileMenus, haptics }
}

test('web keeps the browser menu for videos, Shift, and thumbnails or selections it cannot copy', () => {
  for (const options of [
    { media: 'video' },
    { shift: true },
    { media: 'img', secure: false },
    { selected: true, secure: false },
    { media: 'img', capacitor: true }
  ]) {
    const { event, dispatched, listeners } = openMenu(options)
    assert.equal(event.defaultPrevented, false, JSON.stringify(options))
    assert.equal(event.propagationStopped, false)
    assert.equal(dispatched.length, 0)
    assert.equal(listeners.length, 0, 'native interactions must not suppress the release click')
  }
})

test('Electron and secure web pages merge thumbnail and selected-text actions into the video menu', () => {
  for (const electron of [true, false]) {
    for (const options of [{ media: 'img' }, { selected: true }]) {
      const { event, dispatched } = openMenu({ electron, ...options })
      assert.equal(event.defaultPrevented, true)
      assert.equal(dispatched[0].type, 'opentubex:context-menu')
      assert.equal(dispatched[0].detail.contextEvent, event)
    }
  }
})

test('ordinary card targets retain the video menu, including with a selection elsewhere', () => {
  for (const unrelatedSelection of [false, true]) {
    const { event, dispatched } = openMenu({ unrelatedSelection })
    assert.equal(event.defaultPrevented, true)
    assert.equal(dispatched[0].type, 'opentubex:context-menu')
  }
})

test('touch hold uses the shared bottom menu for media on Capacitor', () => {
  const { event, dispatched, mobileMenus, haptics } = openMenu({ capacitor: true, media: 'img', touch: true })
  assert.equal(event.defaultPrevented, true)
  assert.equal(event.propagationStopped, true)
  assert.equal(dispatched.length, 0)
  assert.equal(mobileMenus.length, 1)
  assert.equal(mobileMenus[0].title, 'Test video')
  assert.equal(mobileMenus[0].actions.value[0].label, 'Play Next')
  assert.equal(haptics.length, 1)
})

test('Android video menus share a public video URL and omit private playlist IDs', async () => {
  const start = source.indexOf('const videoContextMenuItems = computed(')
  const menuSource = source.slice(start, source.indexOf('const phoneLayout', start))
  for (const publicPlaylist of [true, false]) {
    const shared = []
    const context = {
      store: { getters: {} },
      process: { env: { IS_CAPACITOR: true } },
      computed: get => ({ value: get() }),
      videoMenuOptions: { value: [] },
      props: { rowMenuItems: [] },
      t: key => key,
      id: { value: 'video-id' },
      playlistSharable: { value: publicPlaylist },
      playlistIdFinal: { value: publicPlaylist ? 'PL-public' : 'private-id' },
      getYoutubeVideoShareUrl,
      shareLink: url => shared.push(url),
      share: { isSupported: true, shareLink: url => shared.push(url) }
    }
    vm.runInNewContext(menuSource + '\nvideoContextMenuItems.value.find(item => item.label === "Share.Share Link").run()', context)
    assert.deepEqual(shared, [publicPlaylist ? 'https://youtu.be/video-id?list=PL-public' : 'https://youtu.be/video-id'])
  }
})

for (const { capacitor, phone } of [
  { capacitor: true, phone: false },
  { capacitor: false, phone: true },
  { capacitor: false, phone: false },
]) {
  test(`video menu button uses the appropriate menu for capacitor=${capacitor}, phone=${phone}`, () => {
    const start = source.indexOf('function openVideoOptionsMenu() {')
    const handler = source.slice(start, source.indexOf('\nfunction openVideoContextMenu', start))
    const dispatched = []
    const mobileMenus = []
    const items = { value: [{ label: 'Play Next' }] }
    const context = {
      process: { env: { IS_CAPACITOR: capacitor } },
      PHONE_LAYOUT_QUERY: '(max-width: 600px), (max-height: 600px)',
      cancelMenuHold () {},
      displayTitle: { value: 'Test video' },
      videoContextMenuItems: items,
      sheetVideoContextMenuItems: items,
      mobileThumbnailActions: { value: [] },
      openMobileContextActions: menu => mobileMenus.push(menu),
      videoMenuButton: {
        value: {
          $el: {
            querySelector: () => ({
              focus () {},
              getBoundingClientRect: () => ({ left: 10, right: 30, bottom: 40 })
            })
          }
        }
      },
      document: { body: { dir: 'ltr' } },
      window: {
        dispatchEvent: event => dispatched.push(event),
        matchMedia: () => ({ matches: phone })
      },
      CustomEvent: class {
        constructor (type, options) { this.type = type; this.detail = options.detail }
      }
    }
    vm.runInNewContext(handler + '\nopenVideoOptionsMenu()', context)
    if (capacitor || phone) {
      assert.equal(dispatched.length, 0, 'mobile taps must not open the desktop context menu')
      assert.equal(mobileMenus.length, 1)
      assert.equal(mobileMenus[0].title, 'Test video')
      assert.equal(mobileMenus[0].actions, items)
    } else {
      assert.equal(mobileMenus.length, 0)
      assert.equal(dispatched[0].type, 'opentubex:context-menu')
      assert.equal(dispatched[0].detail.items, items)
      assert.equal(dispatched[0].detail.x, 10)
      assert.equal(dispatched[0].detail.y, 40)
    }
  })
}
