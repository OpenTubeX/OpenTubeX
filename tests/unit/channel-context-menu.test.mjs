import assert from 'node:assert/strict'
import test from 'node:test'

import { canonicalChannelAvatarUrl } from '../../src/renderer/helpers/playlist-bookmarks.js'
import { loadModule } from '../helpers/load-module.mjs'

test('channel context menus tolerate non-string imported subscription thumbnails', async () => {
  const id = 'UCaaaaaaaaaaaaaaaaaaaaaa'
  const prefix = 'app://index.html#'
  const link = {
    href: `${prefix}/channel/${id}`,
    dataset: {},
    getAttribute: () => null,
    closest: () => null,
    querySelector: () => null,
    textContent: 'Imported channel'
  }

  for (const thumbnail of [{ url: 'invalid' }, true, 123]) {
    const { getChannelLinkDetails } = await loadModule('src/renderer/helpers/channel-context-menu.js', {
      window: { location: { href: `${prefix}/history` } },
      canonicalChannelAvatarUrl,
      store: {
        getters: {
          getSubscribedChannelsById: new Map([[id, { thumbnail }]]),
          getChannelThumbnail: () => null
        }
      }
    }, { shallow: true })
    const details = getChannelLinkDetails(link)
    assert.equal(details.id, id)
    assert.equal(details.name, 'Imported channel')
    assert.equal(details.thumbnail, null)
  }
})
