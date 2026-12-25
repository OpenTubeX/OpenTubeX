import assert from 'node:assert/strict'
import test from 'node:test'
import { setUpComponent } from '../helpers/mount-component.mjs'

async function createSwitcher() {
  const timers = new Map()
  const ticks = []
  const work = { previews: 0, capturePause: [], scroll: 0, activated: [] }
  const visible = { value: false }
  const tabs = [{ id: 'first' }, { id: 'second' }, { id: 'third' }]
  const { cycleTabSwitcher, cancelTabSwitcher, handleKeyboardShortcutKeyup } = await setUpComponent('src/renderer/components/TabBar/TabSwitcherOverlay.vue', {
    stand: {
      tabSwitcherVisible: visible,
      process: { env: { IS_ELECTRON: true } },
      store: { getters: { getActiveTabId: 'first', getTabs: tabs, getShowTabPreviews: true }, dispatch: (_, id) => work.activated.push(id) },
      window: {
        ftElectron: {
          tabs: {
            setPreviewCapturePaused: paused => work.capturePause.push(paused),
            getCachedPreviews: async () => { work.previews++; return {} }
          }
        }
      },
      nextTick: callback => ticks.push(callback),
      document: { getElementById: () => ({ scrollIntoView: () => work.scroll++ }) },
      setTimeout: callback => { timers.set(callback, callback); return callback },
      clearTimeout: id => timers.delete(id)
    }
  })
  return {
    cycleTabSwitcher,
    cancelTabSwitcher,
    handleKeyboardShortcutKeyup,
    visible,
    work,
    timers,
    flushRender() { for (const callback of ticks.splice(0)) callback() },
    release() { handleKeyboardShortcutKeyup({ key: 'Control', ctrlKey: false, preventDefault() {} }) },
    openMenu() { for (const callback of [...timers.values()]) { timers.delete(callback); callback() } }
  }
}

test('quick Ctrl+Tab skips menu rendering and preview work', async () => {
  const switcher = await createSwitcher()
  switcher.cycleTabSwitcher(1)
  assert.equal(switcher.visible.value, false, 'A quick switch must not mount the menu')
  switcher.release()
  switcher.openMenu()
  assert.deepEqual(switcher.work, { previews: 0, capturePause: [], scroll: 0, activated: ['second'] })
  assert.equal(switcher.visible.value, false)
})

test('holding Control opens once and commits the latest selection on release', async () => {
  const switcher = await createSwitcher()
  switcher.cycleTabSwitcher(-1)
  switcher.handleKeyboardShortcutKeyup({ key: 'Tab', ctrlKey: true, preventDefault() {} })
  switcher.openMenu()
  assert.equal(switcher.visible.value, true)
  switcher.cycleTabSwitcher(-1)
  switcher.cycleTabSwitcher(1)
  switcher.flushRender()
  assert.deepEqual(switcher.work, { previews: 1, capturePause: [true], scroll: 1, activated: [] })
  switcher.release()
  assert.deepEqual(switcher.work.activated, ['third'])
  assert.deepEqual(switcher.work.capturePause, [true, false])
  assert.equal(switcher.visible.value, false)
})

test('cancelling a visible switch never activates or reopens it', async () => {
  const switcher = await createSwitcher()
  switcher.cycleTabSwitcher(1)
  switcher.openMenu()
  switcher.cancelTabSwitcher()
  switcher.openMenu()
  switcher.release()
  switcher.flushRender()
  assert.equal(switcher.visible.value, false)
  assert.deepEqual(switcher.work.activated, [])
  assert.equal(switcher.work.scroll, 0)
  assert.deepEqual(switcher.work.capturePause, [true, false])
  // A new gesture starts from the active tab, not the cancelled selection.
  switcher.cycleTabSwitcher(-1)
  switcher.release()
  assert.deepEqual(switcher.work.activated, ['third'])
})
