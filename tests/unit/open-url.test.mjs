import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

const { getDirectOpenUrl } = await loadModule('src/main/openUrl.js', {}, { modules: { 'src/main/tabs/TabManager.js': {} } })

test('embed links open their playlist or video', () => {
  for (const [url, route] of [
    ['https://www.youtube-nocookie.com/embed/videoseries?list=PLexample', '/playlist/PLexample'],
    ['https://www.youtube.com/embed/aaaaaaaaaaa?list=PLexample', '/watch/aaaaaaaaaaa?playlistId=PLexample'],
    ['https://www.youtube.com/embed/aaaaaaaaaaa?start=90', '/watch/aaaaaaaaaaa?timestamp=90'],
    ['https://www.youtube.com/shorts/aaaaaaaaaaa', '/watch/aaaaaaaaaaa?short=true'],
  ]) {
    assert.equal(getDirectOpenUrl(url, 'app://bundle/index.html'), `app://bundle/index.html#${route}`)
  }
})
