import assert from 'node:assert/strict'
import test from 'node:test'

import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const [{ getDirectOpenUrl }] = await importWithStubs([sourceUrl('src/main/openUrl.js')], {
  electron: { BrowserWindow: {} },
  [sourceUrl('src/main/tabs/TabManager.js')]: { TabManager: {} },
})

test('embed links open their playlist or video', () => {
  for (const [url, route] of [
    ['https://www.youtube-nocookie.com/embed/videoseries?list=PLexample', '/playlist/PLexample'],
    ['https://www.youtube.com/embed/aaaaaaaaaaa?list=PLexample', '/watch/aaaaaaaaaaa?playlistId=PLexample'],
    ['https://www.youtube.com/shorts/aaaaaaaaaaa', '/watch/aaaaaaaaaaa?short=true'],
  ]) {
    assert.equal(getDirectOpenUrl(url, 'app://bundle/index.html'), `app://bundle/index.html#${route}`)
  }
})
