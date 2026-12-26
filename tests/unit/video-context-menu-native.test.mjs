import assert from 'node:assert/strict'
import test from 'node:test'
import { getYoutubeVideoShareUrl } from '../../src/renderer/helpers/share.js'
import { setUpListVideo } from '../helpers/list-video.mjs'
import { loadModule } from '../helpers/load-module.mjs'

const items = { value: [{ label: 'Play Next' }] }
const sheetItems = { value: [{ label: 'Play Next' }] }

/** The menu of a video card. */
async function loadCardMenu (stand) {
  const { useCardContextMenu } = await loadModule('src/renderer/composables/useCardContextMenu.js', {
    onBeforeUnmount () {},
    ...stand
  })
  return useCardContextMenu({ items, sheetItems, title: () => 'Test video' })
}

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
  const menu = await loadCardMenu({
    process: { env: { IS_ELECTRON: electron, IS_CAPACITOR: capacitor } },
    Element,
    window: {
      isSecureContext: secure,
      getSelection: () => selection,
      dispatchEvent: event => dispatched.push(event)
    },
    document: { addEventListener: type => listeners.push(type) },
    inject: () => menu => mobileMenus.push(menu),
    lightHaptic: () => { if (capacitor) haptics.push('impact') },
  })
  menu.openContextMenu(event)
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
    const button = { focus () {} }
    const menu = await loadCardMenu({
      process: { env: { IS_CAPACITOR: capacitor } },
      inject: () => {},
      window: {
        dispatchEvent: event => dispatched.push(event),
        matchMedia: () => ({ matches: phone })
      },
    })
    menu.openOptionsMenu(button)
    if (capacitor || phone) {
      assert.deepEqual(dispatched.map(event => event.type), ['opentubex:mobile-context-menu'], 'mobile taps must not open the desktop context menu')
      assert.equal(dispatched[0].detail.title, 'Test video')
      assert.equal(dispatched[0].detail.actions, sheetItems)
    } else {
      assert.equal(dispatched[0].type, 'opentubex:context-menu')
      assert.equal(dispatched[0].detail.items, items)
      assert.equal(dispatched[0].detail.trigger, button, 'the menu follows its button')
    }
  })
}
