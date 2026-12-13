import assert from 'node:assert/strict'
import test from 'node:test'
import { getReplyMentionLength, getTwitchChatTarget, mentionsTwitchAccount, parseTwitchChatRemoval, parseTwitchIrcCommand, parseTwitchIrcMessage, parseTwitchSharedChat, parseTwitchMembership, parseTwitchRecentMessages, parseTwitchRoomState, parseTwitchReplayPage } from '../../src/renderer/views/ExternalMedia/twitchChat.js'
import { readTwitchReplayResponse } from '../../src/twitchChatReplayRequest.js'
import { parseTwitchBadges } from '../../src/renderer/views/ExternalMedia/twitchBadges.js'

test('detects only Twitch live channels and VODs', () => {
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/Example_1', true), { type: 'live', id: 'example_1' })
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/xqc', true), { type: 'live', id: 'xqc' })
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/videos/12345', false), { type: 'replay', id: '12345' })
  assert.equal(getTwitchChatTarget('https://www.twitch.tv/Example_1', false), null)
  assert.equal(getTwitchChatTarget('https://twitch.tv.evil.test/Example_1', true), null)
  assert.equal(getTwitchChatTarget('https://www.twitch.tv/Example_1/clip/Foo', true), null)
})

test('parses tagged IRC chat without interpreting message text as markup', () => {
  const message = parseTwitchIrcMessage('@badge-info=subscriber/14;badges=moderator/1,subscriber/12,final-fantasy-xiv-fan-festival-2026-eu---content-unlock-quest-chat/1;display-name=Viewer;color=#123ABC;id=abc;tmi-sent-ts=1234 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :<b>hello</b>')
  assert.deepEqual(message, { id: 'abc', login: 'viewer', name: 'Viewer', text: '<b>hello</b>', color: '#123ABC', timestamp: 1234, emotes: [], badges: ['moderator/1', 'subscriber/12', 'final-fantasy-xiv-fan-festival-2026-eu---content-unlock-quest-chat/1'] })
  assert.deepEqual(parseTwitchIrcMessage('@badges=;id=abc :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :hello').badges, [])
  assert.equal(parseTwitchIrcMessage('PING :tmi.twitch.tv'), null)
})

test('parses replies with their escaped parent message and thread', () => {
  const message = parseTwitchIrcMessage('@display-name=Replier;id=r2;reply-parent-display-name=Parent;reply-parent-msg-body=a\\sb\\:c\\\\d=e;reply-parent-msg-id=p1;reply-parent-user-login=Parent;reply-thread-parent-msg-id=t1;reply-thread-parent-user-login=starter;tmi-sent-ts=5 :replier!replier@replier.tmi.twitch.tv PRIVMSG #example :@Parent hi')
  assert.deepEqual(message.reply, { id: 'p1', login: 'parent', name: 'Parent', text: 'a b;c\\d=e', threadId: 't1' })
  assert.equal(message.login, 'replier')
  // Replies to the start of a thread name no other thread start.
  assert.equal(parseTwitchIrcMessage('@id=r1;reply-parent-msg-id=p1;reply-parent-user-login=parent :replier!replier@replier.tmi.twitch.tv PRIVMSG #example :hi').reply.threadId, 'p1')
  assert.equal('reply' in parseTwitchIrcMessage('@id=m1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :hi'), false)
  assert.equal(getReplyMentionLength(message.text, message.reply), '@Parent '.length)
  assert.equal(getReplyMentionLength('@Someone hi', message.reply), 0)
  // Copies in the other channels of a shared chat mention the name and the login.
  const localized = { id: 'p1', login: 'parent_1', name: 'Pärent', text: '', threadId: 'p1' }
  assert.equal(getReplyMentionLength('@Pärent @parent_1 hi', localized), '@Pärent @parent_1 '.length)
  assert.equal(getReplyMentionLength('@parent_1 @Someone hi', localized), '@parent_1 '.length)
})

test('reads the recent messages of a chat, oldest first, without the deleted ones', () => {
  const sender = (login, displayName) => ({ login, displayName, chatColor: '#00FF7F', displayBadges: [{ setID: 'subscriber', version: '12' }, { setID: 'bad id', version: '1' }] })
  const messages = parseTwitchRecentMessages({
    data: {
      channel: {
        recentChatMessages: [
          {
            id: 'm2',
            sentAt: '2026-12-06T12:00:02Z',
            sender: sender('Replier', 'Replier'),
            content: { text: '@Starter hi Kappa', fragments: [{ text: '@Starter hi ', content: { __typename: 'Mention' } }, { text: 'Kappa', content: { __typename: 'Emote', id: '25' } }] },
            parentMessage: { id: 'm1', sender: { login: 'starter', displayName: 'Starter' }, content: { text: 'hello' } },
            threadParentMessage: { id: 'm1' }
          },
          { id: 'm1', sentAt: '2026-12-06T12:00:01Z', sourceChannel: { id: '222' }, sender: sender('starter', ''), content: { text: 'hello', fragments: [{ text: 'hello', content: null }] }, parentMessage: null, threadParentMessage: null },
          { id: 'm3', sentAt: '2026-12-06T12:00:03Z', deletedAt: '2026-12-06T12:00:04Z', sender: sender('spammer', 'Spammer'), content: { text: 'spam', fragments: [] } },
          { id: 'm4', sentAt: 'never', sender: sender('other', 'Other'), content: { text: 'x', fragments: [] } }
        ]
      }
    }
  })
  assert.deepEqual(messages, [
    // In a shared chat, messages name the channel they were sent in.
    { id: 'm1', login: 'starter', name: 'starter', text: 'hello', sourceRoomId: '222', color: '#00FF7F', timestamp: Date.parse('2026-12-06T12:00:01Z'), emotes: [], badges: ['subscriber/12'] },
    {
      id: 'm2',
      login: 'replier',
      name: 'Replier',
      text: '@Starter hi Kappa',
      reply: { id: 'm1', login: 'starter', name: 'Starter', text: 'hello', threadId: 'm1' },
      color: '#00FF7F',
      timestamp: Date.parse('2026-12-06T12:00:02Z'),
      emotes: [{ id: '25', start: 12, end: 16 }],
      badges: ['subscriber/12']
    }
  ])
  assert.throws(() => parseTwitchRecentMessages({ errors: [{ message: 'unauthenticated' }], data: { channel: null } }))
})

test('finds the messages meant for the account', () => {
  const reply = { id: 'p1', login: 'me_1', name: 'Me', text: '', threadId: 'p1' }
  assert.equal(mentionsTwitchAccount({ login: 'other', text: 'hi @Me_1!' }, 'me_1'), true)
  assert.equal(mentionsTwitchAccount({ login: 'other', text: 'me_1 is here' }, 'me_1'), true)
  assert.equal(mentionsTwitchAccount({ login: 'other', text: 'thanks', reply }, 'me_1'), true)
  assert.equal(mentionsTwitchAccount({ login: 'other', text: 'me_12 and xme_1' }, 'me_1'), false)
  assert.equal(mentionsTwitchAccount({ login: 'me_1', text: '@me_1', own: true }, 'me_1'), false)
  assert.equal(mentionsTwitchAccount({ login: 'other', text: '@me_1' }, ''), false)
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

test('parses the chat modes Twitch sends when joining, and the ones that change later', () => {
  assert.deepEqual(
    parseTwitchRoomState('@emote-only=0;followers-only=10;r9k=1;room-id=12345;slow=30;subs-only=0 :tmi.twitch.tv ROOMSTATE #example'),
    { emoteOnly: false, subscribersOnly: false, uniqueMessages: true, followersOnlyMinutes: 10, slowSeconds: 30 }
  )
  assert.deepEqual(parseTwitchRoomState('@followers-only=-1;room-id=12345 :tmi.twitch.tv ROOMSTATE #example'), { followersOnlyMinutes: -1 })
  assert.deepEqual(parseTwitchRoomState('@emote-only=1;room-id=12345 :tmi.twitch.tv ROOMSTATE #example'), { emoteOnly: true })
  assert.deepEqual(parseTwitchRoomState('@slow=abc :tmi.twitch.tv ROOMSTATE #example'), { slowSeconds: 0 })
  assert.equal(parseTwitchRoomState('@id=1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :ROOMSTATE #example'), null)
})

test('parses shared chat messages with the badges of the channel they were sent in', () => {
  const tags = 'badges=bits/100;display-name=Viewer;id=copy-1;room-id=111;source-badges=moderator/1,subscriber/12;source-id=original-1;source-room-id=222;tmi-sent-ts=5'
  const foreign = parseTwitchIrcMessage(`@${tags} :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :hi`)
  assert.equal(foreign.id, 'copy-1')
  assert.equal(foreign.sourceRoomId, '222')
  // The original's ID, which the chat's recent messages use
  assert.equal(foreign.sourceId, 'original-1')
  assert.deepEqual(foreign.badges, ['moderator/1', 'subscriber/12'])
  // Messages sent in the channel itself keep its badges.
  const own = parseTwitchIrcMessage('@badges=vip/1;id=m1;room-id=111;source-badges=vip/1;source-room-id=111 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :hi')
  assert.equal(own.sourceRoomId, '111')
  assert.equal('sourceId' in own, false)
  assert.deepEqual(own.badges, ['vip/1'])
  assert.equal('sourceRoomId' in parseTwitchIrcMessage('@badges=;id=m2;room-id=111 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :hi'), false)
})

test('parses the messages moderators remove', () => {
  assert.deepEqual(parseTwitchChatRemoval('@login=viewer;room-id=;target-msg-id=abc-123;tmi-sent-ts=1 :tmi.twitch.tv CLEARMSG #example :what was said'), { type: 'message', id: 'abc-123' })
  assert.deepEqual(parseTwitchChatRemoval('@ban-duration=600;room-id=111;target-user-id=333;tmi-sent-ts=1 :tmi.twitch.tv CLEARCHAT #example :Viewer_1'), { type: 'user', login: 'viewer_1' })
  assert.deepEqual(parseTwitchChatRemoval('@room-id=111;tmi-sent-ts=1 :tmi.twitch.tv CLEARCHAT #example'), { type: 'all' })
  // Only Twitch's own commands remove messages, not chat text that looks like them.
  assert.equal(parseTwitchChatRemoval('@id=m1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :CLEARCHAT #example'), null)
})

test('reads the channels that share a chat, without those that left', () => {
  const owner = (id, login, stream) => ({ id, login, displayName: login.toUpperCase(), profileImageURL: `https://static-cdn.jtvnw.net/${login}.png`, stream })
  const body = {
    data: {
      sharedChatSession: {
        status: 'ACTIVE',
        participants: [
          { status: 'ACTIVE', channel: { owner: owner('111', 'first', { viewersCount: 1200 }) } },
          { status: 'ACTIVE', channel: { owner: owner('222', 'second', null) } },
          { status: 'INACTIVE', channel: { owner: owner('333', 'third', { viewersCount: 5 }) } },
          { status: 'ACTIVE', channel: { owner: { id: 'not an id', login: 'bad' } } }
        ]
      }
    }
  }
  assert.deepEqual(parseTwitchSharedChat(body), [
    { id: '111', login: 'first', name: 'FIRST', avatar: 'https://static-cdn.jtvnw.net/first.png', viewers: 1200 },
    { id: '222', login: 'second', name: 'SECOND', avatar: 'https://static-cdn.jtvnw.net/second.png', viewers: null }
  ])
  assert.equal(parseTwitchSharedChat({ data: { sharedChatSession: null } }), null)
  // A session that only the channel itself is left in is no longer shared.
  body.data.sharedChatSession.participants.splice(1, 1)
  assert.equal(parseTwitchSharedChat(body), null)
  assert.throws(() => parseTwitchSharedChat({ errors: [{ message: 'failed' }] }))
})

test('parses who is in the chat, and who joins and leaves it', () => {
  assert.deepEqual(parseTwitchMembership(':viewer.tmi.twitch.tv 353 viewer = #example :Example helper  lurker'), { left: false, logins: ['example', 'helper', 'lurker'] })
  assert.deepEqual(parseTwitchMembership(':helper!helper@helper.tmi.twitch.tv JOIN #example'), { left: false, logins: ['helper'] })
  assert.deepEqual(parseTwitchMembership(':lurker!lurker@lurker.tmi.twitch.tv PART #example'), { left: true, logins: ['lurker'] })
  // Messages that only read like them are chat.
  assert.equal(parseTwitchMembership('@id=1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :lurker PART #example'), null)
  assert.equal(parseTwitchMembership(':viewer.tmi.twitch.tv 366 viewer #example :End of /NAMES list'), null)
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
              message: { userColor: '#123ABC', fragments: [{ text: 'Hello ' }, { text: 'world' }], userBadges: [{ setID: 'vip', version: '1' }, { setID: null }] }
            }
          }]
        }
      }
    }
  })
  assert.deepEqual(page, {
    messages: [{ id: 'm1', login: '', name: 'Viewer', text: 'Hello world', color: '#123ABC', offset: 12.5, emotes: [], badges: ['vip/1'] }],
    channelId: null,
    cursor: 'next'
  })
})

test('loads badge images only from Twitch', () => {
  const image = 'https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0'
  const badges = parseTwitchBadges([
    { setID: 'moderator', version: '1', title: 'Moderator', imageURL: `${image}/1` },
    { setID: 'vip', version: '1', title: 'VIP', imageURL: 'https://tracker.example/badges/v1/b817aba4/1' },
    { setID: 'subscriber', version: '0', title: 'Subscriber', imageURL: null }
  ])
  assert.deepEqual([...badges], [['moderator/1', { title: 'Moderator', src: `${image}/1`, srcset: `${image}/2 2x, ${image}/3 4x` }]])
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
