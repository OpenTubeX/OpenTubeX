import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, nextTick, reactive, ref } from 'vue'

import { loadModule, loadModules } from '../helpers/load-module.mjs'
import { mountComponent, setUpComponent } from '../helpers/mount-component.mjs'

async function setup(t, options = {}) {
  const tabs = ref([
    { id: 'pinned', isPinned: true },
    { id: 'first' },
    { id: 'middle' },
    { id: 'last' },
  ])
  const calls = []
  const service = {
    async createTab() {
      calls.push(['create'])
      tabs.value = [...tabs.value, { id: 'landing', loadState: 'loaded', isActive: true }]
      return 'landing'
    },
    async closeTab(id) {
      calls.push(['close', id])
      tabs.value = tabs.value.filter(tab => tab.id !== id)
      return true
    },
    async activateTab(id) {
      calls.push(['activate', id])
      return true
    },
    findLoadedReplacementTabId(id, excludedTabIds) {
      return tabs.value.find(tab => tab.id !== id && !excludedTabIds.has(tab.id))?.id ?? null
    },
    setPinned(id, pinned) {
      calls.push(['pin', id, pinned])
      tabs.value = tabs.value.map(tab => tab.id === id ? { ...tab, isPinned: pinned } : tab)
    },
    loadTab(id) {
      calls.push(['load', id])
      tabs.value = tabs.value.map(tab => tab.id === id ? { ...tab, loadState: 'mounting' } : tab)
    },
    async unloadTab(id) {
      calls.push(['unload', id])
      tabs.value = tabs.value.map(tab => tab.id === id ? { ...tab, loadState: 'unloaded' } : tab)
    },
    async reloadTab(id) { calls.push(['reload', id]) },
  }
  const { useCapacitorTabActions } = await loadModule('src/renderer/components/TabBar/useCapacitorTabActions.js', {
    inject: () => options.confirmation ?? null,
    MULTIPLE_TABS_CONFIRM_THRESHOLD: 5,
    tabMediaCoordinator: { getPlaybackState: () => 'none' },
    useI18n: () => ({ t: key => key }),
    getCapacitorTabService: () => service,
    showToast: toast => calls.push(['toast', toast.message]),
  }, { shallow: true, reuse: true })
  const scope = effectScope()
  t.after(() => scope.stop())
  const actions = scope.run(() => useCapacitorTabActions({
    tabs,
    requestExit: () => calls.push(['exit']),
    afterClose: () => calls.push(['afterClose']),
    ...options,
  }))
  return { tabs, calls, actions, service }
}

test('selecting the context tab reveals selection and tapping toggles without activating', async t => {
  const { actions, calls } = await setup(t)
  actions.openTabActions('middle')
  actions.selectActionTab()
  assert.equal(actions.selecting.value, true)
  assert.equal(actions.actionTab.value, null)
  assert.deepEqual([...actions.selectedTabIds.value], ['middle'])
  await actions.activateTab('first')
  await actions.activateTab('middle')
  assert.deepEqual([...actions.selectedTabIds.value], ['first'])
  assert.deepEqual(calls, [])
  actions.clearSelection()
  assert.equal(actions.selecting.value, false)
  await actions.activateTab('last')
  assert.deepEqual(calls, [['activate', 'last']])
})

for (const [position, expected] of [
  ['before', ['first']],
  ['other', ['first', 'last']],
]) {
  test(`close ${position} preserves pinned and context tabs`, async t => {
    const { actions, tabs, calls } = await setup(t)
    actions.openTabActions('middle')
    await actions.closeRelatedTabs(position)
    assert.deepEqual(calls.filter(call => call[0] === 'close').map(call => call[1]), expected)
    assert.ok(tabs.value.some(tab => tab.id === 'pinned'))
    assert.ok(tabs.value.some(tab => tab.id === 'middle'))
    assert.equal(actions.actionTab.value, null)
  })
}

test('closing all tabs keeps the pinned ones, even those pinned meanwhile', async t => {
  const { actions, tabs, service } = await setup(t)
  const { closeTab } = service
  service.closeTab = id => {
    if (id === 'first') service.setPinned('last', true)
    return closeTab(id)
  }
  await actions.closeAllTabs()
  assert.deepEqual(tabs.value.map(tab => tab.id), ['pinned', 'last'])
})

test('close selection closes exactly the selected tabs and clears selection', async t => {
  const { actions, tabs, calls } = await setup(t)
  actions.openTabActions('first')
  actions.selectActionTab()
  actions.toggleTabSelection('last')
  await actions.closeSelectedTabs()
  assert.deepEqual(tabs.value.map(tab => tab.id), ['pinned', 'middle'])
  assert.deepEqual(calls, [['close', 'first'], ['close', 'last'], ['afterClose']])
  assert.equal(actions.selecting.value, false)
})

test('closing several tabs asks first and keeps them all when cancelled', async t => {
  const prompts = []
  let answer = false
  const { actions, tabs, calls } = await setup(t, {
    confirmation: { confirm: async (count, action) => { prompts.push([count, action]); return answer } },
  })
  tabs.value = [...tabs.value, { id: 'fifth' }, { id: 'sixth' }]
  actions.openTabActions('pinned')
  await actions.closeRelatedTabs('other')
  assert.deepEqual(prompts, [[5, 'close']])
  assert.equal(tabs.value.length, 6)
  assert.equal(actions.closingTabs.value, false)

  answer = true
  actions.openTabActions('pinned')
  await actions.closeRelatedTabs('other')
  assert.deepEqual(tabs.value.map(tab => tab.id), ['pinned'])
  assert.equal(calls.filter(call => call[0] === 'close').length, 5)
})

test('selection actions change only eligible selected tabs', async t => {
  const { actions, tabs, calls } = await setup(t)
  tabs.value = tabs.value.map(tab => ({
    ...tab,
    loadState: tab.id === 'first' ? 'unloaded' : 'loaded',
  }))
  actions.toggleTabSelection('pinned')
  actions.toggleTabSelection('first')
  actions.toggleTabSelection('middle')
  assert.equal(actions.canPinSelectedTabs.value, true)
  assert.equal(actions.canUnpinSelectedTabs.value, true)
  assert.equal(actions.canLoadSelectedTabs.value, true)
  assert.equal(actions.canUnloadSelectedTabs.value, true)

  await actions.runSelectedTabAction('pin')
  await actions.runSelectedTabAction('unpin')
  await actions.runSelectedTabAction('load')
  await actions.runSelectedTabAction('unload')
  await actions.runSelectedTabAction('reload')

  assert.deepEqual(calls, [
    ['pin', 'first', true], ['pin', 'middle', true],
    ['pin', 'pinned', false], ['pin', 'first', false], ['pin', 'middle', false],
    ['load', 'first'],
    ['unload', 'pinned'], ['unload', 'middle'],
    ['reload', 'pinned'], ['reload', 'first'], ['reload', 'middle'],
  ])
  assert.deepEqual([...actions.selectedTabIds.value], ['pinned', 'first', 'middle'])
})

test('a running selection action rejects a second action and releases the busy state', async t => {
  const { actions, service, calls } = await setup(t)
  actions.toggleTabSelection('first')
  let finish
  service.reloadTab = id => new Promise(resolve => {
    calls.push(['reload', id])
    finish = resolve
  })
  const pending = actions.runSelectedTabAction('reload')
  assert.equal(actions.runningSelectionAction.value, true)
  await actions.runSelectedTabAction('pin')
  finish()
  await pending
  assert.deepEqual(calls, [['reload', 'first']])
  assert.equal(actions.runningSelectionAction.value, false)
})

test('bulk unload skips a presented tab that is no longer active', async t => {
  const presentedTabId = ref('first')
  const { actions, tabs, calls } = await setup(t, { presentedTabId })
  tabs.value = tabs.value.map(tab => ({
    ...tab,
    loadState: 'loaded',
    isActive: tab.id === 'middle',
  }))
  actions.toggleTabSelection('first')
  assert.equal(actions.canUnloadSelectedTabs.value, false)
  actions.toggleTabSelection('middle')
  assert.equal(actions.canUnloadSelectedTabs.value, true)
  await actions.runSelectedTabAction('unload')
  assert.deepEqual(calls, [['activate', 'pinned'], ['unload', 'middle']])
})

test('unloading every selected tab creates an unselected landing tab first', async t => {
  const { actions, tabs, calls } = await setup(t)
  tabs.value = tabs.value.slice(0, 2).map(tab => ({
    ...tab,
    loadState: 'loaded',
    isActive: tab.id === 'pinned',
  }))
  tabs.value.forEach(tab => actions.toggleTabSelection(tab.id))
  await actions.runSelectedTabAction('unload')
  assert.deepEqual(calls, [['create'], ['unload', 'pinned'], ['unload', 'first']])
  assert.deepEqual([...actions.selectedTabIds.value], ['pinned', 'first'])
  assert.equal(tabs.value.find(tab => tab.id === 'landing')?.loadState, 'loaded')
  assert.ok(tabs.value.filter(tab => actions.selectedTabIds.value.has(tab.id))
    .every(tab => tab.loadState === 'unloaded'))
})

test('bulk unload reports a failed landing-tab creation', async t => {
  const { actions, tabs, service, calls } = await setup(t)
  tabs.value = tabs.value.slice(0, 2).map(tab => ({ ...tab, loadState: 'loaded' }))
  tabs.value.forEach(tab => actions.toggleTabSelection(tab.id))
  service.createTab = async () => {
    calls.push(['create'])
    return null
  }
  await actions.runSelectedTabAction('unload')
  assert.deepEqual(calls, [
    ['create'],
    ['toast', 'Context Menu.Unload Tabs Failed'],
  ])
  assert.equal(actions.runningSelectionAction.value, false)
})

test('a rejected bulk unload reports the failure and continues', async t => {
  const { actions, service, calls } = await setup(t)
  actions.toggleTabSelection('first')
  actions.toggleTabSelection('middle')
  service.unloadTab = async id => {
    calls.push(['unload', id])
    if (id === 'first') throw new Error('tab failed')
    return true
  }
  await actions.runSelectedTabAction('unload')
  assert.deepEqual(calls, [
    ['unload', 'first'],
    ['toast', 'Context Menu.Unload Tabs: tab failed'],
    ['unload', 'middle'],
  ])
  assert.equal(actions.runningSelectionAction.value, false)
})

test('closing every selected tab leaves a fresh landing tab instead of exiting', async t => {
  const { actions, tabs, calls } = await setup(t)
  tabs.value.forEach(tab => actions.toggleTabSelection(tab.id))
  await actions.closeSelectedTabs()
  assert.deepEqual(calls, [
    ['create'], ['close', 'pinned'], ['close', 'first'],
    ['close', 'middle'], ['close', 'last'], ['afterClose'],
  ])
  assert.deepEqual(tabs.value.map(tab => tab.id), ['landing'])
})

test('a refused close keeps the remaining selection available for retry', async t => {
  const { actions, service, tabs, calls } = await setup(t)
  actions.openTabActions('first')
  actions.selectActionTab()
  actions.toggleTabSelection('middle')
  const close = service.closeTab
  service.closeTab = async id => id === 'middle' ? false : close(id)
  await actions.closeSelectedTabs()
  await nextTick()
  assert.deepEqual(tabs.value.map(tab => tab.id), ['pinned', 'middle', 'last'])
  assert.equal(actions.selecting.value, true)
  assert.deepEqual([...actions.selectedTabIds.value], ['middle'])
  assert.equal(actions.closingTabs.value, false)
  assert.deepEqual(calls, [['close', 'first']])
})

test('failed closure stops the batch and always releases the busy state', async t => {
  const { actions, service } = await setup(t)
  service.closeTab = async () => { throw new Error('navigation failed') }
  actions.openTabActions('middle')
  await assert.rejects(actions.closeRelatedTabs('other'), /navigation failed/)
  assert.equal(actions.closingTabs.value, false)
})

test('tablet selection arrows move focus without toggling or activating tabs', async () => {
  const focused = []
  const targets = ['first', 'middle', 'last'].map(id => ({
    dataset: { tabId: id },
    focus() { focused.push(id) },
  }))
  const { handleTabListKeydown } = await setUpComponent('src/renderer/components/TabBar/CapacitorTabletTabBar.vue', {
    stand: {
      selecting: { value: true },
      tabs: { value: targets.map(target => ({ id: target.dataset.tabId })) },
      activeTabId: { value: 'first' },
      tabsViewportRef: { value: { querySelectorAll: () => targets } },
      activateTab() { throw new Error('Arrow keys must not toggle selection') },
      getComputedStyle: () => ({ direction: 'ltr' }),
    },
  })
  for (const [key, current, expected] of [
    ['ArrowRight', 0, 'middle'], ['ArrowRight', 1, 'last'],
    ['Home', 2, 'first'], ['End', 0, 'last'],
  ]) {
    handleTabListKeydown({
      key,
      target: { closest: () => ({ querySelector: () => targets[current] }) },
      preventDefault() {},
    })
    assert.equal(focused.at(-1), expected)
  }
})

test('an unavailable close submenu keeps keyboard focus on its Back button', async () => {
  let focused = false
  const { setMenu } = await setUpComponent('src/renderer/components/TabBar/CapacitorTabActionsMenu.vue', {
    props: { actions: { actionTab: null }, mode: 'phone' },
    stand: {
      actionList: { value: { scrollTop: 24, querySelector: () => null } },
      actionContent: { value: {} },
      submenuBack: { value: { focus() { focused = true } } },
    },
  })
  await setMenu('close')
  assert.equal(focused, true)
})

test('closing the bulk action menu restores focus after Escape and while an action runs', async () => {
  const focused = []
  const actions = reactive({
    selectedTabIds: new Set(['tab']),
    selectedTabLinks: [],
    closingTabs: false,
    runningSelectionAction: false,
    runSelectedTabAction(action) {
      assert.equal(action, 'unload')
      actions.runningSelectionAction = true
    },
  })
  const { bindings: controls } = await mountComponent('src/renderer/components/TabBar/CapacitorTabSelectionControls.vue', {
    props: { actions },
    stand: {
      moreButton: { value: { get disabled() { return actions.runningSelectionAction }, focus() { focused.push('more') } } },
      controlsRoot: { value: { focus() { focused.push('controls') } } },
    },
    load: { shallow: true },
  })
  controls.showActions.value = true
  const escapeCalls = []
  controls.onEscape({
    stopPropagation: () => escapeCalls.push('stop'),
    preventDefault: () => escapeCalls.push('prevent'),
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(controls.showActions.value, false)
  assert.deepEqual(focused, ['more'])
  assert.deepEqual(escapeCalls, ['stop', 'prevent'])

  controls.onEscape({
    stopPropagation: () => escapeCalls.push('unexpected stop'),
    preventDefault: () => escapeCalls.push('unexpected prevent'),
  })
  assert.deepEqual(escapeCalls, ['stop', 'prevent'])

  controls.showActions.value = true
  await controls.run('unload')
  assert.equal(controls.showActions.value, false)
  assert.deepEqual(focused, ['more', 'controls'])
})

test('the reopen button taps from the keyboard after its list was opened, but not after a touch hold', async () => {
  const timers = []
  const [{ useHoldAction }] = await loadModules([
    'src/renderer/components/TabBar/useHoldAction.js',
    'src/renderer/helpers/pointerHold.js',
  ], {
    setTimeout: callback => timers.push(callback),
    clearTimeout() {},
  }, { shallow: true })
  const calls = []
  const hold = useHoldAction(() => calls.push('hold'))
  const tap = () => calls.push('tap')

  hold.keydown({ key: 'ContextMenu', preventDefault() {} })
  hold.click({ detail: 0 }, tap)
  assert.deepEqual(calls, ['hold', 'tap'])

  calls.length = 0
  hold.start({ button: 0, pointerId: 1, clientX: 0, clientY: 0 })
  timers.pop()()
  hold.click({ detail: 1 }, tap)
  hold.click({ detail: 1 }, tap)
  assert.deepEqual(calls, ['hold', 'tap'], 'only the click ending the hold is skipped')
})
