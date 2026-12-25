import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive, ref } from 'vue'

import { setUpListVideo } from '../helpers/list-video.mjs'

test('mobile thumbnail actions retain availability, state, and handlers', async () => {
  const calls = []
  const quickBookmarkPlaylist = ref({ playlistName: 'Favorites' })
  const stand = {
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true, IS_NATIVE: true } },
    store: { getters: reactive({ getTabsEnabled: true }) },
    extraThumbnailActionButton: ref(null),
    isInAnyPlaylist: ref(false),
    isQuickBookmarkEnabled: ref(true),
    quickBookmarkIconText: ref('Bookmark'),
    quickBookmarkIcon: ref(['far', 'bookmark']),
    quickBookmarkPlaylist,
    isInQuickBookmarkPlaylist: ref(false),
    inUserPlaylist: ref(false),
    verticalMoveControls: ref(true),
    canToggleLiveReminder: ref(false),
    liveReminderActive: ref(false),
    liveReminderLoading: ref(false),
    handleOptionsClick: option => calls.push(option),
    toggleQuickBookmarked: () => calls.push('bookmark'),
    moveVideoUp: () => calls.push('up'),
    moveVideoDown: () => calls.push('down'),
    removeFromPlaylist: () => calls.push('remove'),
    toggleLiveReminder: () => calls.push('reminder')
  }
  const setUp = props => setUpListVideo(stand, props)
  const { mobileThumbnailActions: actions, mobilePlaylistPickerOpen } = await setUp()
  assert.equal(actions.value.length, 3)
  assert.equal(actions.value[0].label, 'Context Menu.Open in a Background Tab')
  assert.deepEqual(Array.from(actions.value, action => action.shortLabel), ['Context Menu.Background Tab', 'User Playlists.Save', 'Favorites'])
  actions.value.forEach(action => action.run())
  assert.equal(mobilePlaylistPickerOpen.value, true)
  assert.deepEqual(calls, ['openBackgroundTab', 'bookmark'])
  stand.isInQuickBookmarkPlaylist.value = true
  assert.equal(actions.value[2].pressed, true)
  stand.store.getters.getHidePlaylists = true
  assert.equal((await setUp({ quickBookmarkButtonEnabled: false })).mobileThumbnailActions.value.length, 1)
  stand.inUserPlaylist.value = true
  stand.canToggleLiveReminder.value = true
  stand.liveReminderLoading.value = true
  stand.extraThumbnailActionButton.value = { title: 'Extra', icon: ['fas', 'eye'] }
  const { mobileThumbnailActions: rowActions } = await setUp({ quickBookmarkButtonEnabled: false, canMoveVideoUp: true, canMoveVideoDown: true, canRemoveFromPlaylist: true })
  assert.equal(rowActions.value.length, 5)
  assert.equal(rowActions.value.at(-1).enabled, false)
  rowActions.value.slice(0, 4).forEach(action => action.run())
  assert.deepEqual(calls.slice(2), ['openBackgroundTab', 'up', 'down', 'remove'])
  stand.store.getters.getTabsEnabled = false
  assert.equal(rowActions.value.length, 4)
  assert.ok(rowActions.value.every(action => action.label !== 'Context Menu.Open in a Background Tab'))
})
