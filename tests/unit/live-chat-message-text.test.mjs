import assert from 'node:assert/strict'
import test from 'node:test'
import { Misc, YTNodes } from 'youtubei.js'

import { createLocalFeedParsers } from '../../src/renderer/helpers/api/local-feed-parsers.js'
import { mightContainAutolink } from '../../src/renderer/helpers/descriptionLinks.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

const { parseLocalTextRuns } = createLocalFeedParsers(() => false)

const loadLiveChat = stand => setUpComponent('src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', {
  props: { channelId: 'channel-id' },
  stand: { YTNodes, autolinker: { link: text => text }, mightContainAutolink, parseLocalTextRuns, ...stand },
})

const { parseLiveChatComment, parseLiveChatSuperChat } = await loadLiveChat()

function simpleText(value) {
  return new Misc.Text({ simpleText: value })
}

test('parses a live-chat message represented as simple text', () => {
  const parsed = parseLiveChatComment({
    id: 'message-id',
    message: simpleText('<message>'),
    author: {
      id: 'author-id',
      name: 'Author',
      thumbnails: [{ url: 'avatar' }],
      badges: [],
      is_moderator: false
    }
  })

  assert.equal(parsed.message, '&lt;message&gt;')
})

test('parses a paid live-chat message represented as simple text', () => {
  const parsed = parseLiveChatSuperChat({
    id: 'message-id',
    message: simpleText('<paid message>'),
    purchase_amount: '$5.00',
    author: {
      id: 'author-id',
      name: 'Author',
      thumbnails: [{ url: 'avatar' }]
    }
  })

  assert.equal(parsed.message, '&lt;paid message&gt;')
  assert.equal(parsed.author.name, 'Author')
})

test('preserves the donor handle from a paid-message node', () => {
  const message = new YTNodes.LiveChatPaidMessage({
    id: 'donation',
    authorName: { simpleText: '@donor' },
    authorExternalChannelId: 'donor-channel',
    authorPhoto: { thumbnails: [{ url: 'avatar' }] },
    message: { simpleText: 'Thank you!' },
    purchaseAmountText: { simpleText: '$10.00' },
    contextMenuEndpoint: {},
    contextMenuAccessibility: { accessibilityData: { label: 'Menu' } },
    timestampUsec: '1000000'
  })

  const parsed = parseLiveChatSuperChat(message)
  assert.equal(parsed.author.name, '@donor')
  assert.equal(parsed.author.id, 'donor-channel')
  assert.equal(parsed.superChat.amount, '$10.00')
})

test('links endpoint runs even when their label has no punctuation', async () => {
  const linked = []
  const { parseLiveChatMessage } = await loadLiveChat({
    autolinker: {
      link: text => {
        linked.push(text)
        return `<linked>${text}</linked>`
      }
    }
  })

  const parsed = parseLiveChatMessage({
    runs: [{
      text: 'Watch',
      endpoint: {
        metadata: { page_type: 'WEB_PAGE_TYPE_WATCH', url: '/watch?v=dQw4w9WgXcQ' },
        payload: { videoId: 'dQw4w9WgXcQ' }
      }
    }]
  })

  assert.equal(linked.length, 1)
  assert.match(parsed, /^<linked>/)
})

test('marks live-chat authors with a VERIFIED badge as verified', () => {
  const message = new YTNodes.LiveChatTextMessage({
    id: 'message-id',
    message: { simpleText: 'Hello' },
    authorName: { simpleText: '@creator' },
    authorExternalChannelId: 'creator-channel',
    authorPhoto: { thumbnails: [{ url: 'avatar' }] },
    authorBadges: [{ liveChatAuthorBadgeRenderer: { icon: { iconType: 'VERIFIED' }, tooltip: 'VERIFIED' } }],
    contextMenuEndpoint: {},
    contextMenuAccessibility: { accessibilityData: { label: 'Menu' } },
    timestampUsec: '1000000'
  })

  assert.equal(parseLiveChatComment(message).author.isVerified, true)
})
