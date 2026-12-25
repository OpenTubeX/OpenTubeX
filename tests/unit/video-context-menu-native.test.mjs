import assert from 'node:assert/strict'
import test from 'node:test'
import { getYoutubeVideoShareUrl } from '../../src/renderer/helpers/share.js'
import { setUpListVideo } from '../helpers/list-video.mjs'
import { loadModule } from '../helpers/load-module.mjs'

/**
 * @param {{ media?: false | 'img' | 'video', secure?: boolean, shift?: boolean } & Record<string, boolean>} [options]
 */
async function openMenu ({ electron = false, capacitor = false, media = false, secure = true, shift = false, selected = false, unrelatedSelection = false, touch = false } = {}) {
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
  const page = {
    process: { env: { IS_ELECTRON: electron, IS_CAPACITOR: capacitor } },
    window: {
      isSecureContext: secure,
      getSelection: () => selection,
      dispatchEvent: event => dispatched.push(event)
    },
  }
  const { keepsBrowserContextMenu } = await loadModule('src/renderer/helpers/browserContextMenu.js', { ...page, Element })
  const { openVideoContextMenu } = await setUpListVideo({
    ...page,
    document: { addEventListener: type => listeners.push(type) },
    keepsBrowserContextMenu,
    displayTitle: { value: 'Test video' },
    mobileThumbnailActions: { value: [] },
    openMobileContextActions: menu => mobileMenus.push(menu),
    lightHaptic: () => { if (capacitor) haptics.push('impact') },
    videoContextMenuItems: { value: [{ label: 'Play Next', icon: ['fas', 'forward-step'], quickAction: true }] },
    sheetVideoContextMenuItems: { value: [{ label: 'Play Next', icon: ['fas', 'forward-step'], quickAction: true }] },
  })
  openVideoContextMenu(event)
  return { event, dispatched, listeners, mobileMenus, haptics }
}

test('web keeps the browser menu for videos, Shift, and thumbnails or selections it cannot copy', async () => {
  for (const options of [
    { media: 'video' },
    { shift: true },
    { media: 'img', secure: false },
    { selected: true, secure: false },
    { media: 'img', capacitor: true }
  ]) {
    const { event, dispatched, listeners } = await openMenu(options)
    assert.equal(event.defaultPrevented, false, JSON.stringify(options))
    assert.equal(event.propagationStopped, false)
    assert.equal(dispatched.length, 0)
    assert.equal(listeners.length, 0, 'native interactions must not suppress the release click')
  }
})

test('Electron and secure web pages merge thumbnail and selected-text actions into the video menu', async () => {
  for (const electron of [true, false]) {
    for (const options of [{ media: 'img' }, { selected: true }]) {
      const { event, dispatched } = await openMenu({ electron, ...options })
      assert.equal(event.defaultPrevented, true)
      assert.equal(dispatched[0].type, 'opentubex:context-menu')
      assert.equal(dispatched[0].detail.contextEvent, event)
    }
  }
})

test('Android video menus share a public video URL and omit private playlist IDs', async () => {
  for (const publicPlaylist of [true, false]) {
    const shared = []
    const { videoContextMenuItems } = await setUpListVideo({
      process: { env: { IS_CAPACITOR: true } },
      videoMenuOptions: { value: [] },
      id: { value: 'video-id' },
      playlistSharable: { value: publicPlaylist },
      playlistIdFinal: { value: publicPlaylist ? 'PL-public' : 'private-id' },
      getYoutubeVideoShareUrl,
      share: { isSupported: true, shareLink: url => shared.push(url) }
    })
    videoContextMenuItems.value.find(item => item.label === 'Share.Share Link').run()
    assert.deepEqual(shared, [publicPlaylist ? 'https://youtu.be/video-id?list=PL-public' : 'https://youtu.be/video-id'])
  }
})

for (const { capacitor, phone } of [
  { capacitor: true, phone: false },
  { capacitor: false, phone: true },
  { capacitor: false, phone: false },
]) {
  test(`video menu button uses the appropriate menu for capacitor=${capacitor}, phone=${phone}`, async () => {
    const dispatched = []
    const mobileMenus = []
    const items = { value: [{ label: 'Play Next' }] }
    const button = { focus () {} }
    const { openVideoOptionsMenu } = await setUpListVideo({
      process: { env: { IS_CAPACITOR: capacitor } },
      displayTitle: { value: 'Test video' },
      videoContextMenuItems: items,
      sheetVideoContextMenuItems: items,
      mobileThumbnailActions: { value: [] },
      openMobileContextActions: menu => mobileMenus.push(menu),
      videoMenuButton: { value: { $el: { querySelector: () => button } } },
      window: {
        dispatchEvent: event => dispatched.push(event),
        matchMedia: () => ({ matches: phone })
      },
    })
    openVideoOptionsMenu()
    if (capacitor || phone) {
      assert.equal(dispatched.length, 0, 'mobile taps must not open the desktop context menu')
      assert.equal(mobileMenus.length, 1)
      assert.equal(mobileMenus[0].title, 'Test video')
      assert.equal(mobileMenus[0].actions, items)
    } else {
      assert.equal(mobileMenus.length, 0)
      assert.equal(dispatched[0].type, 'opentubex:context-menu')
      assert.equal(dispatched[0].detail.items, items)
      assert.equal(dispatched[0].detail.trigger, button, 'the menu follows its button')
    }
  })
}
