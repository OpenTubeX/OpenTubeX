import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTROL_BAR_BUTTON_DEFINITIONS,
  getControlBarButtonDefinitions,
  getDefaultControlBarButtons,
  getRemovedControlBarButtons,
  getShownControlBarButtons,
  normalizeControlBarButtons,
  replaceShownControlBarButtons,
} from '../../src/renderer/helpers/controlBarButtons.js'

test('mobile only offers the buttons of its compact control bar', () => {
  assert.deepEqual(getControlBarButtonDefinitions(true).map(({ id }) => id), ['chapters', 'timestampMarker', 'captions', 'menu', 'pictureInPicture', 'rotateScreen', 'fullscreen'])
  assert.deepEqual(getControlBarButtonDefinitions(false).map(({ id }) => id), CONTROL_BAR_BUTTON_DEFINITIONS.map(({ id }) => id).filter(id => id !== 'rotateScreen'))
  assert.deepEqual(normalizeControlBarButtons(['fullscreen', 'theatreMode', 'menu', 'autoplay'], true), ['fullscreen', 'menu'])
  // Only the apps can rotate the screen.
  assert.equal(getControlBarButtonDefinitions(true, true).some(({ id }) => id === 'rotateScreen'), false)
})

test('the player menu offers the buttons that are not on the full control bar', () => {
  const menuControls = ['quality', 'audioTracks', 'playbackRate', 'loop']
  assert.deepEqual(getRemovedControlBarButtons(getDefaultControlBarButtons(false), false), [...menuControls, 'timestampNote', 'timestampMarker', 'hideVideo'])
  assert.deepEqual(getRemovedControlBarButtons(['captions', 'menu', 'fullscreen'], false), ['chapters', ...menuControls, 'screenshot', 'timestampNote', 'timestampMarker', 'autoplay', 'hideVideo', 'pictureInPicture', 'theatreMode', 'fullWindow'])
  assert.deepEqual(getRemovedControlBarButtons(['quality', 'loop', ...getDefaultControlBarButtons(false)], false), ['audioTracks', 'playbackRate', 'timestampNote', 'timestampMarker', 'hideVideo'])
  // Capacitor tablets and TVs use the full control bar with the compact buttons,
  // and have no full-window mode
  assert.deepEqual(getRemovedControlBarButtons(getDefaultControlBarButtons(true), true), [...menuControls, 'screenshot', 'timestampNote', 'timestampMarker', 'autoplay', 'hideVideo', 'theatreMode'])
})

test('keeps a custom order, discards invalid entries and always keeps the menu', () => {
  assert.deepEqual(normalizeControlBarButtons(['fullscreen', null, 'captions', 'fullscreen', 'unknown', 1, 'menu'], false), ['fullscreen', 'captions', 'menu'])
  assert.deepEqual(normalizeControlBarButtons(['fullscreen'], false), ['fullscreen', 'menu'])
  assert.deepEqual(normalizeControlBarButtons([], true), ['menu'])
})

test('mobile browsers show the order of the apps and keep the buttons of the desktop site', () => {
  const shown = getControlBarButtonDefinitions(true, true).map(({ id }) => id)
  const saved = getDefaultControlBarButtons(false, true)
  assert.deepEqual(getShownControlBarButtons(saved, shown), getDefaultControlBarButtons(true).filter(id => id !== 'rotateScreen'))
  // Reordering, removing and adding a button leave the others in place.
  assert.deepEqual(replaceShownControlBarButtons(saved, ['chapters', 'menu', 'captions', 'pictureInPicture', 'fullscreen'], shown), ['chapters', 'screenshot', 'autoplay', 'menu', 'captions', 'pictureInPicture', 'theatreMode', 'fullWindow', 'fullscreen'])
  assert.deepEqual(replaceShownControlBarButtons(saved, ['chapters', 'captions', 'menu', 'fullscreen'], shown), ['chapters', 'screenshot', 'autoplay', 'captions', 'menu', 'theatreMode', 'fullWindow', 'fullscreen'])
  assert.deepEqual(replaceShownControlBarButtons(saved, [...getShownControlBarButtons(saved, shown), 'timestampMarker'], shown), [...saved, 'timestampMarker'])
})
