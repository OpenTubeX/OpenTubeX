import assert from 'node:assert/strict'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import { getLocalVodSection } from '../../src/renderer/helpers/localTwitchVod.js'
import { CHAT_PAGE_MESSAGES, getChatPage, parseTwitchChatFile } from '../../src/renderer/helpers/twitchChatFileFormat.js'
import { splitTwitchMessage } from '../../src/renderer/views/ExternalMedia/twitchEmotes.js'

const encode = value => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)).buffer
const comment = (id, offset, message = {}, extra = {}) => ({
  _id: id,
  content_id: '123',
  channel_id: '42',
  content_offset_seconds: offset,
  commenter: { display_name: 'Viewer', name: 'viewer', _id: '7' },
  message: { body: 'hello', fragments: [{ text: 'hello', emoticon: null }], user_badges: [], user_color: null, ...message },
  ...extra
})
const image = Buffer.from('image').toString('base64')

test('reads the chat files of TwitchDownloader, also compressed ones', async () => {
  const file = {
    FileInfo: { Version: { Major: 1, Minor: 4, Patch: 0 } },
    streamer: { name: 'Streamer', login: 'streamer', id: 42 },
    video: {
      title: 'A stream',
      id: '123',
      created_at: '2026-12-01T10:00:00Z',
      start: 0,
      end: 100,
      length: 100,
      viewCount: 5,
      game: 'Just Chatting',
      chapters: [{ startMilliseconds: 0, lengthMilliseconds: 60000, description: 'Just Chatting', gameDisplayName: 'Just Chatting' }]
    },
    comments: [
      comment('b', 20.5),
      comment('a', 1, {
        fragments: [{ text: '😀 ', emoticon: null }, { text: 'Kappa', emoticon: { emoticon_id: '25' } }],
        user_badges: [{ _id: 'subscriber', version: '3' }],
        user_color: '#FF0000'
      }),
      { broken: true }
    ],
    embeddedData: {
      firstParty: [{ id: '25', imageScale: 2, data: image }],
      thirdParty: [{ id: 'x', name: 'catJAM', imageScale: 2, data: image, isZeroWidth: false }],
      twitchBadges: [{ name: 'subscriber', versions: { 3: { title: 'Subscriber', bytes: image } } }]
    }
  }
  for (const buffer of [encode(file), new Uint8Array(gzipSync(JSON.stringify(file))).buffer, encode(`\ufeff${JSON.stringify(file)}`)]) {
    const { video, messages, images } = await parseTwitchChatFile(buffer)
    assert.deepEqual(messages.map(message => message.id), ['a', 'b'])
    assert.deepEqual(messages[0], {
      id: 'a',
      login: 'viewer',
      name: 'Viewer',
      text: '😀 Kappa',
      color: '#FF0000',
      offset: 1,
      emotes: [{ id: '25', start: 2, end: 6 }],
      badges: ['subscriber/3']
    })
    assert.deepEqual([video.id, video.channelId, video.channelLogin, video.channelName, video.title, video.category], ['123', '42', 'streamer', 'Streamer', 'A stream', 'Just Chatting'])
    assert.equal(video.createdAt, Date.UTC(2026, 11, 1, 10))
    assert.deepEqual(video.chapters, [{ start_time: 0, end_time: 60, title: 'Just Chatting' }])
    // TwitchDownloader doesn't say whose emotes it saved
    assert.deepEqual(images.services, ['twitch', 'badges', 'bttv', 'ffz', '7tv'])
    assert.equal(images.thirdParty[0].provider, undefined)
    assert.equal(await images.twitch[0][1].text(), 'image')
    assert.equal(images.badges[0].key, 'subscriber/3')
  }
})

test('finds the video and channel in the messages of older chat files', async () => {
  const { video, images } = await parseTwitchChatFile(encode({
    streamer: { name: 'Streamer', id: 42 },
    video: { start: 0, end: 50 },
    comments: [comment('a', 1)],
    emotes: { firstParty: [], thirdParty: [], twitchBadges: [{ name: 'moderator', versions: { 1: image } }] }
  }))
  assert.deepEqual([video.id, video.channelId, video.channelLogin, video.createdAt], ['123', '42', 'streamer', null])
  assert.deepEqual(images.services, ['badges'])
  assert.equal(images.badges[0].title, 'moderator')

  // The app's own files say whose images they hold, also when the chat used none
  const own = await parseTwitchChatFile(encode({ comments: [comment('a', 1)], embeddedData: { services: ['twitch', 'bttv'], firstParty: [], thirdParty: [] } }))
  assert.deepEqual(own.images.services, ['twitch', 'bttv'])
  for (const invalid of ['[]', '{}', 'null', '<html>']) await assert.rejects(parseTwitchChatFile(encode(invalid)))
})

test('pages through the messages without skipping any, with some earlier ones where playback starts', () => {
  // More messages in one second than a page has
  const messages = Array.from({ length: CHAT_PAGE_MESSAGES * 3 }, (_, index) => ({ id: String(index), offset: index < 50 ? index : 50 }))
  const seen = []
  for (let page = getChatPage(messages, 0); ; page = getChatPage(messages, page.next)) {
    seen.push(...page.messages)
    if (page.next === null) break
  }
  assert.deepEqual(seen, messages)
  const later = getChatPage(messages, 40)
  assert.ok(later.messages[0].offset < 40 && later.messages.some(message => message.offset === 40))
  assert.deepEqual(getChatPage([], 10), { messages: [], next: null })
})

test('a saved image replaces the one that Twitch would load', () => {
  const saved = new Map([['25', { src: 'blob:saved', srcset: '' }]])
  const parts = splitTwitchMessage('Kappa Wave', [{ id: '25', start: 0, end: 4 }, { id: '30', start: 6, end: 9 }], new Map(), true, saved)
  assert.deepEqual([parts[0].emote.name, parts[0].emote.src], ['Kappa', 'blob:saved'])
  // Images that couldn't be saved load as usual
  assert.match(parts[2].emote.src, /^https:\/\/static-cdn\.jtvnw\.net\//)
})

test('tells a part of a VOD from a whole VOD with a cut chat', () => {
  const vod = { start: 0, end: 3600, length: 3600 }
  assert.deepEqual(getLocalVodSection(vod, 3595), { startTime: '', endTime: '' })
  // The first half
  assert.deepEqual(getLocalVodSection(vod, 1800), { startTime: '', endTime: '0:30:00' })
  // A clip, whose own length TwitchDownloader saves as the video's
  const clip = { start: 605.5, end: 635.5, length: 30 }
  assert.deepEqual(getLocalVodSection(clip, 30), { startTime: '0:10:05.500', endTime: '0:10:35.500' })
  assert.deepEqual(getLocalVodSection({ start: 605.5, end: 635, length: 30 }, 30), { startTime: '0:10:05.500', endTime: '0:10:35' })
  // Only the chat was cut
  assert.deepEqual(getLocalVodSection({ start: 600, end: 1200, length: 3600 }, 3600), { startTime: '', endTime: '' })
  assert.deepEqual(getLocalVodSection({ start: 10, end: 3600, length: 3600 }, 3600), { startTime: '', endTime: '' })
  assert.deepEqual(getLocalVodSection({ start: 10, end: 3600, length: 3600 }, 3591), { startTime: '0:00:10', endTime: '1:00:00' })
})
