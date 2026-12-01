import assert from 'node:assert/strict'
import test from 'node:test'
import { getTwitchChatTarget, parseTwitchIrcCommand, parseTwitchIrcMessage, parseTwitchReplayPage } from '../../src/renderer/views/ExternalMedia/twitchChat.js'
import { readTwitchReplayResponse } from '../../src/twitchChatReplayRequest.js'

test('detects only Twitch live channels and VODs', () => {
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/Example_1', true), { type: 'live', id: 'example_1' })
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/xqc', true), { type: 'live', id: 'xqc' })
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/videos/12345', false), { type: 'replay', id: '12345' })
  assert.equal(getTwitchChatTarget('https://www.twitch.tv/Example_1', false), null)
  assert.equal(getTwitchChatTarget('https://twitch.tv.evil.test/Example_1', true), null)
  assert.equal(getTwitchChatTarget('https://www.twitch.tv/Example_1/clip/Foo', true), null)
})

test('parses tagged IRC chat without interpreting message text as markup', () => {
  const message = parseTwitchIrcMessage('@display-name=Viewer;color=#123ABC;id=abc;tmi-sent-ts=1234 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :<b>hello</b>')
  assert.deepEqual(message, { id: 'abc', name: 'Viewer', text: '<b>hello</b>', color: '#123ABC', timestamp: 1234, emotes: [] })
  assert.equal(parseTwitchIrcMessage('PING :tmi.twitch.tv'), null)
})

test('parses the confirmations and refusals of messages the account sends', () => {
  assert.deepEqual(
    parseTwitchIrcCommand('@badges=;color=#FF0000;display-name=Viewer;emote-sets=0;id=c894a812;mod=0;subscriber=0;user-type= :tmi.twitch.tv USERSTATE #example'),
    { command: 'USERSTATE', tags: { badges: '', color: '#FF0000', 'display-name': 'Viewer', 'emote-sets': '0', id: 'c894a812', mod: '0', subscriber: '0', 'user-type': '' }, channel: '#example', text: '' }
  )
  assert.deepEqual(
    parseTwitchIrcCommand('@msg-id=msg_followersonly :tmi.twitch.tv NOTICE #example :This room is in 10 minutes followers-only mode.'),
    { command: 'NOTICE', tags: { 'msg-id': 'msg_followersonly' }, channel: '#example', text: 'This room is in 10 minutes followers-only mode.' }
  )
  assert.equal(parseTwitchIrcCommand(':tmi.twitch.tv NOTICE * :Login authentication failed').channel, '*')
  assert.equal(parseTwitchIrcCommand('@id=1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :USERSTATE #example'), null)
})

test('parses VOD comments and continuation cursor', () => {
  const page = parseTwitchReplayPage({
    data: {
      video: {
        comments: {
          pageInfo: { hasNextPage: true },
          edges: [{
            cursor: 'next',
            node: {
              id: 'm1',
              contentOffsetSeconds: 12.5,
              commenter: { displayName: 'Viewer' },
              message: { userColor: '#123ABC', fragments: [{ text: 'Hello ' }, { text: 'world' }] }
            }
          }]
        }
      }
    }
  })
  assert.deepEqual(page, {
    messages: [{ id: 'm1', name: 'Viewer', text: 'Hello world', color: '#123ABC', offset: 12.5, emotes: [] }],
    channelId: null,
    cursor: 'next'
  })
})

test('limits replay responses even when their content length is missing', async () => {
  const oversized = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(600_000))
      controller.enqueue(new Uint8Array(600_000))
      controller.close()
    }
  }))
  await assert.rejects(readTwitchReplayResponse(oversized), /too large/)
  const valid = new Response(JSON.stringify([{ data: { video: null } }]))
  assert.deepEqual(await readTwitchReplayResponse(valid), { data: { video: null } })
})
