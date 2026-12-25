import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'

test('loading IPC reports only aggregate transitions across loading sources', async () => {
  const messages = []
  const { TabNavigationService } = await loadModule('src/renderer/tabs/TabNavigationService.js', {
    window: { ftElectron: { tabs: { setLoading: (...args) => messages.push(args) } } }
  }, { shallow: true })
  const navigation = new TabNavigationService({}, {})
  navigation.setLoadingSource('tab', 'loader', false)
  navigation.setLoadingSource('tab', 'route', true)
  navigation.setLoadingSource('tab', 'loader', true)
  navigation.setLoadingSource('tab', 'loader', true)
  navigation.setLoadingSource('tab', 'route', false)
  navigation.setLoadingSource('other', 'loader', true)
  navigation.setLoadingSource('tab', 'loader', false)
  navigation.setLoadingSource('tab', 'loader', false)
  assert.deepEqual(messages, [[true, 'tab'], [true, 'other'], [false, 'tab']])
})
