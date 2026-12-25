import assert from 'node:assert/strict'
import test from 'node:test'

import { mountComponent } from '../helpers/mount-component.mjs'

for (const electron of [true, false]) {
  for (const homeRetained of [true, false]) {
    test(`failed navigation write ${homeRetained ? 'retains Home' : 'redirects persisted Home removal'} on ${electron ? 'Electron' : 'web'}`, async () => {
      const calls = []
      const store = {
        getters: { getNavigationItems: ['home'], getLandingPage: 'subscriptions' },
        dispatch: async action => {
          calls.push(action)
          if (action === 'updateNavigationItems') {
            // The settings queue rolls an optimistic re-add back to the last
            // successful write, which may already have removed Home.
            store.getters.getNavigationItems = homeRetained ? ['home'] : ['subscriptions']
            return false
          }
        },
      }
      const { bindings: { updateItems } } = await mountComponent('src/renderer/components/NavigationCustomizer/NavigationCustomizer.vue', {
        stand: {
          listenForOutsidePress: () => () => {},
          store,
          process: { env: { IS_ELECTRON: electron } },
          useRoute: () => ({ path: '/home' }),
          useRouter: () => ({ replace: async ({ path }) => calls.push(path) }),
        },
      })
      assert.equal(await updateItems(['home', 'subscriptions']), false)
      assert.deepEqual(calls, homeRetained
        ? ['updateNavigationItems']
        : [
            'updateNavigationItems', electron ? 'redirectHomeTabsToLandingPage' : '/subscriptions',
          ])
    })
  }
}
