import store from '../store/index'

/**
 * The menu entries that open a page in a new tab, window or incognito tab.
 * @param {(key: string) => string} t
 * @param {(options: object) => unknown} open opens the page with these options of `openInternalPath`
 * @returns {object[]}
 */
export function openElsewhereMenuItems(t, open) {
  const items = []
  if (store.getters.getTabsEnabled) {
    items.push({
      label: t('Context Menu.Open in a New Tab'),
      shortLabel: t('New Tab'),
      quickAction: true,
      icon: ['fas', 'arrow-up-right-from-square'],
      run: () => open({ doCreateNewTab: true, makeActive: !store.getters.getOpenNewTabsInBackground })
    })
  }
  if (process.env.IS_ELECTRON) {
    items.push({
      label: t('Context Menu.Open in a New Window'),
      shortLabel: t('New Window'),
      quickAction: true,
      icon: ['fas', 'up-right-from-square'],
      run: () => open({ doCreateNewWindow: true })
    })
  }
  if (store.getters.getIncognitoTabsEnabled) {
    items.push({
      label: t('Context Menu.Open in an Incognito Tab'),
      icon: ['fas', 'user-secret'],
      run: () => open({ doCreateNewTab: true, incognito: true })
    })
  }
  return items
}
