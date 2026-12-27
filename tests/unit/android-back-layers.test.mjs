import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'
import { combineAndroidBackPreviews } from '../../src/renderer/helpers/androidBackGesture.js'
import { loadModule } from '../helpers/load-module.mjs'

const useAndroidBack = async (stand, options = {}) => (await loadModule('src/renderer/composables/useAndroidBack.js', stand)).useAndroidBack(options)

function animation() {
  return {
    currentTime: 0,
    playState: 'paused',
    finished: Promise.resolve(),
    pause() { this.playState = 'paused' },
    play() { this.playState = 'finished' },
    reverse() { this.playState = 'finished' },
    cancel() { this.playState = 'idle' },
  }
}

test('a declined player preview falls back to the next preview for the whole gesture', async () => {
  const combine = combineAndroidBackPreviews
  const calls = []
  const preview = (name, available) => ({
    begin: () => { calls.push(`${name}:begin`); return available },
    update: progress => calls.push(`${name}:${progress}`),
    finish: async commit => calls.push(`${name}:${commit}`),
    cancel: () => calls.push(`${name}:cancel`),
  })
  const combined = combine([preview('player', false), null, preview('page', true)])
  assert.equal(combined.begin(), true)
  combined.update(0.5)
  await combined.finish(true)
  assert.deepEqual(calls, ['player:begin', 'page:begin', 'page:0.5', 'page:true'])
  assert.equal(combine([preview('player', false)]).begin(), false)
})

test('only popups close on Back, not panels controlled by expanded disclosure buttons', async () => {
  const elements = new Map()
  const element = (role, attributes = {}) => ({
    matches: selector => selector.split(', ').some(part => part === `[role="${role}"]`),
    closest: selector => selector.includes('aria-expanded') && attributes.controls ? { getAttribute: () => attributes.controls } : null,
  })
  elements.set('menu', element('menu'))
  elements.set('panel', element('region'))
  const { getAndroidBackPopup: getPopup } = await useAndroidBack({ document: { getElementById: id => elements.get(id) } })
  assert.equal(getPopup(element(null, { controls: 'menu' })), elements.get('menu'))
  assert.equal(getPopup(element(null, { controls: 'panel' })), null)
  const scoped = { closest: selector => selector.includes('data-settings-escape-scope') ? 'picker' : null }
  assert.equal(getPopup(scoped), 'picker')
})

async function bottomSheet({ canDismissOnBack, onDismiss = () => {} } = {}) {
  const previews = []
  const backdrop = { style: {}, animate: () => animation() }
  const element = {
    style: {},
    parentElement: backdrop,
    animate: () => animation(),
  }
  backdrop.querySelector = () => element
  const sheet = ref(null)
  let dismissed = 0
  const { useBottomSheetDismiss } = await loadModule('src/renderer/composables/useBottomSheetDismiss.js', {
    requestAnimationFrame: callback => setImmediate(callback),
    cancelAnimationFrame: clearImmediate,
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true } },
    onBeforeUnmount() {},
    createAndroidBackSlidePreview: () => null,
    applyAnimationSpeed: animation => animation,
    isReducedMotionEnabled: () => false,
    holdPageGesture: () => () => {},
    registerAndroidBackSheet: (_element, preview) => { previews.push(preview); return () => {} },
    getComputedStyle: () => ({ transform: 'none' }),
    getModalBackdropStyle: () => ({ backgroundColor: 'rgb(0 0 0 / 48%)', backdropFilter: 'none' }),
    window: { removeEventListener() {} },
  })
  const sheetApi = useBottomSheetDismiss(sheet, () => { dismissed++; onDismiss() }, { canDismissOnBack })
  sheet.value = element
  return { sheetApi, previews, element, backdrop, dismissed: () => dismissed }
}

test('a bottom sheet keeps its ordinary Back while it would return to a parent submenu', async () => {
  const submenu = { open: true }
  const f = await bottomSheet({ canDismissOnBack: () => !submenu.open })
  await nextTick()
  assert.equal(f.previews[0].begin(), false)
  submenu.open = false
  assert.equal(f.previews[0].begin(), true)
  await f.previews[0].finish(false)
  assert.equal(f.dismissed(), 0)
})

test('Back targets a focused popup inside a prompt before the prompt itself', async () => {
  const picker = {}
  const prompt = { contains: element => element === picker }
  const document = {
    activeElement: picker,
    querySelector: () => null,
    querySelectorAll: selector => selector.startsWith('.prompt') ? [prompt] : [],
  }
  const { getAndroidBackTarget: getTarget } = await useAndroidBack({ document, HTMLElement: Object }, { settingsWindowOpen: { value: false } })
  assert.equal(getTarget(), picker)
  document.activeElement = {}
  assert.equal(getTarget(), prompt)
})

for (const focusedInsideOverview of [false, true]) {
  test(`Android Back prioritizes the tab overview and preserves ${focusedInsideOverview ? 'nested action focus' : 'background search'}`, async () => {
    const focused = {}
    let menu = null
    const overview = { contains: element => focusedInsideOverview && element === focused }
    const search = { contains: element => !focusedInsideOverview && element === focused }
    const { getAndroidBackTarget } = await useAndroidBack({
      HTMLElement: Object,
      document: {
        activeElement: focused,
        querySelectorAll: () => [],
        querySelector: selector => selector.endsWith('.phoneTabMenu')
          ? menu
          : { '.capacitorPhoneTabDialog': overview, '.topNav.phoneSearchOpen': search }[selector] ?? null,
      },
    }, { settingsWindowOpen: ref(false) })
    assert.equal(getAndroidBackTarget(), focusedInsideOverview ? focused : overview)
    menu = { contains: () => false }
    assert.equal(getAndroidBackTarget(), menu, 'the open menu closes even without the focus')
  })
}

test('Back targets a color picker teleported out of settings before the settings window', async () => {
  const settingsWindow = { contains: () => false }
  const field = {}
  const popover = { contains: element => element === field }
  const document = {
    activeElement: field,
    querySelector: selector => selector === '.colorPickerPopover' ? popover : selector === '.settingsWindow' ? settingsWindow : null,
    querySelectorAll: () => [],
  }
  const back = await useAndroidBack({ document, HTMLElement: Object }, { settingsWindowOpen: { value: true } })
  const getTarget = back.getAndroidBackTarget
  assert.equal(getTarget(), field)
  document.activeElement = {}
  assert.equal(getTarget(), popover, 'the picker closes even when focus stayed outside it')
  const getPopup = back.getAndroidBackPopup
  assert.equal(getPopup({ closest: selector => selector.includes('.colorPickerPopover') ? popover : null }), popover)
})

test('Back closes a focused context menu as a popup', async () => {
  const menu = {}
  const { getAndroidBackPopup: getPopup } = await useAndroidBack()
  assert.equal(getPopup({ closest: selector => selector.split(', ').includes('.contextMenu') ? menu : null }), menu)
})
