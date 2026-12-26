import assert from 'node:assert/strict'
import test from 'node:test'
import { getReplyMentionLength, mentionsTwitchAccount, parseTwitchAction, parseTwitchChatColor, parseTwitchChatNotice, parseTwitchChatRemoval, parseTwitchChatUser, parseTwitchIrcCommand, parseTwitchIrcMessage, parseTwitchSharedChat, parseTwitchMembership, parseTwitchRecentMessages, parseTwitchRoomState, parseTwitchReplayPage, parseTwitchUserNotice } from '../../src/renderer/views/ExternalMedia/twitchChat.js'
import { parseTwitchCheermotes, splitTwitchMessageText } from '../../src/renderer/views/ExternalMedia/twitchMessageParts.js'
import { parseTwitchBadges } from '../../src/renderer/views/ExternalMedia/twitchBadges.js'

test('parses tagged IRC chat without interpreting message text as markup', () => {
  const message = parseTwitchIrcMessage('@badge-info=subscriber/14;badges=moderator/1,subscriber/12,final-fantasy-xiv-fan-festival-2026-eu---content-unlock-quest-chat/1;display-name=Viewer;color=#123ABC;id=abc;tmi-sent-ts=1234 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :<b>hello</b>')
  assert.deepEqual(message, { id: 'abc', login: 'viewer', name: 'Viewer', text: '<b>hello</b>', color: '#123ABC', timestamp: 1234, emotes: [], badges: ['moderator/1', 'subscriber/12', 'final-fantasy-xiv-fan-festival-2026-eu---content-unlock-quest-chat/1'], subscriberMonths: 14 })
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

test('reads what the notices of refused messages say, for the app to say it in its language', () => {
  assert.deepEqual(parseTwitchChatNotice('msg_followersonly', 'This room is in followers-only mode. Follow example to join the community!'), { type: 'Followers Only' })
  assert.deepEqual(parseTwitchChatNotice('msg_followersonly_zero', ''), { type: 'Followers Only' })
  assert.deepEqual(parseTwitchChatNotice('msg_rejected_mandatory', ''), { type: 'Rejected' })
  // How long to wait is only in Twitch's English text.
  assert.deepEqual(
    parseTwitchChatNotice('msg_slowmode', 'This room is in slow mode and you are sending messages too quickly. You will be able to talk again in 27 seconds.'),
    { type: 'Slow Mode', seconds: 27 }
  )
  assert.deepEqual(parseTwitchChatNotice('msg_timedout', 'You are timed out for 1 more second.'), { type: 'Timed Out', seconds: 1 })
  assert.deepEqual(
    parseTwitchChatNotice('msg_followersonly_followed', 'This room is in 1 week, 2 days followers-only mode. You have been following for 3 minutes. Continue following to chat!'),
    { type: 'Followers Only Followed', seconds: 9 * 86400 }
  )
  // Without it, and for notices the app doesn't know, Twitch's text shows.
  assert.deepEqual(parseTwitchChatNotice('msg_timedout', 'You are timed out.'), { type: 'other' })
  assert.deepEqual(parseTwitchChatNotice('msg_followersonly_followed', 'Continue following to chat!'), { type: 'other' })
  assert.deepEqual(parseTwitchChatNotice('msg_something_new', 'Something new'), { type: 'other' })
  assert.deepEqual(parseTwitchChatNotice('toString', ''), { type: 'other' })
  // The chat's modes show their changes already.
  assert.deepEqual(parseTwitchChatNotice('followers_on', 'This room is now in 10 minutes followers-only mode.'), { type: 'modeChange' })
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
  assert.deepEqual(parseTwitchChatRemoval('@ban-duration=600;room-id=111;target-user-id=333;tmi-sent-ts=1 :tmi.twitch.tv CLEARCHAT #example :Viewer_1'), { type: 'user', login: 'viewer_1', duration: 600, timestamp: 1 })
  // Bans have no duration.
  assert.deepEqual(parseTwitchChatRemoval('@room-id=111;target-user-id=333;tmi-sent-ts=2 :tmi.twitch.tv CLEARCHAT #example :Viewer_1'), { type: 'user', login: 'viewer_1', duration: null, timestamp: 2 })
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

test('parses /me messages, whose emotes count from their text, and how viewers made their messages stand out', () => {
  const action = parseTwitchIrcMessage('@emotes=25:6-10;id=a1;tmi-sent-ts=1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :\u0001ACTION waves Kappa\u0001')
  assert.equal(action.text, 'waves Kappa')
  assert.equal(action.action, true)
  assert.deepEqual(action.emotes, [{ id: '25', start: 6, end: 10 }])
  assert.equal('action' in parseTwitchIrcMessage('@id=a2 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :ACTION is a word'), false)
  assert.deepEqual(parseTwitchAction('/me waves'), { text: 'waves', action: true })
  assert.deepEqual(parseTwitchAction('/medium'), { text: '/medium', action: false })

  const special = parseTwitchIrcMessage('@bits=100;custom-reward-id=0f3a-reward;first-msg=1;id=a3;msg-id=highlighted-message :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :Cheer100 hi')
  assert.equal(special.bits, 100)
  assert.equal(special.first, true)
  assert.equal(special.highlighted, true)
  assert.equal(special.rewardId, '0f3a-reward')
  assert.equal(parseTwitchIrcMessage('@id=a4;msg-id=gigantified-emote-message :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :Kappa').gigantified, true)
})

test('parses subscription, gift, raid, and announcement notices with what the viewer added', () => {
  const notice = tags => parseTwitchUserNotice(`@${tags} :tmi.twitch.tv USERNOTICE #example`)
  const resub = parseTwitchUserNotice('@badges=subscriber/6;color=#FF0000;display-name=Fan;emotes=25:6-10;id=n1;login=fan;msg-id=resub;msg-param-cumulative-months=7;msg-param-sub-plan=2000;room-id=111;system-msg=Fan\\ssubscribed\\sat\\sTier\\s2.;tmi-sent-ts=5 :tmi.twitch.tv USERNOTICE #example :great Kappa')
  assert.deepEqual(resub, {
    id: 'n1',
    login: 'fan',
    name: 'Fan',
    text: 'great Kappa',
    color: '#FF0000',
    timestamp: 5,
    emotes: [{ id: '25', start: 6, end: 10 }],
    badges: ['subscriber/6'],
    notice: { type: 'sub', tier: '2', months: 7, system: 'Fan subscribed at Tier 2.' }
  })
  assert.deepEqual(notice('display-name=Gifter;id=n2;login=gifter;msg-id=subgift;msg-param-community-gift-id=42;msg-param-recipient-display-name=Lucky;msg-param-sub-plan=1000').notice,
    { type: 'subgift', tier: '1', recipient: 'Lucky', giftId: '42', system: '' })
  assert.deepEqual(notice('id=n3;login=gifter;msg-id=submysterygift;msg-param-community-gift-id=42;msg-param-mass-gift-count=5;msg-param-sub-plan=3000').notice,
    { type: 'submysterygift', tier: '3', count: 5, giftId: '42', system: '' })
  assert.deepEqual(notice('id=n4;login=raider;msg-id=raid;msg-param-viewerCount=1234').notice, { type: 'raid', viewers: 1234, system: '' })
  assert.deepEqual(notice('id=n5;login=sub;msg-id=sub;msg-param-cumulative-months=1;msg-param-sub-plan=Prime').notice, { type: 'sub', tier: 'prime', months: 1, system: '' })
  assert.deepEqual(notice('id=n6;login=new;msg-id=ritual;msg-param-ritual-name=new_chatter').notice, { type: 'newchatter', system: '' })
  assert.deepEqual(notice('id=n7;login=fan;msg-id=viewermilestone;msg-param-category=watch-streak;msg-param-value=10').notice, { type: 'watchstreak', count: 10, system: '' })
  assert.deepEqual(notice('id=n12;login=fan;msg-id=giftpaidupgrade;msg-param-sender-login=gifter;msg-param-sender-name=Gifter').notice, { type: 'giftupgrade', gifter: 'Gifter', system: '' })
  assert.deepEqual(notice('id=n13;login=fan;msg-id=anongiftpaidupgrade').notice, { type: 'giftupgrade', gifter: '', system: '' })
  assert.deepEqual(notice('id=n14;login=fan;msg-id=primepaidupgrade;msg-param-sub-plan=2000').notice, { type: 'primeupgrade', tier: '2', system: '' })
  assert.deepEqual(notice('id=n15;login=fan;msg-id=communitypayforward;msg-param-prior-gifter-display-name=Gifter').notice, { type: 'payforward', recipient: '', system: '' })
  assert.deepEqual(notice('id=n16;login=fan;msg-id=standardpayforward;msg-param-recipient-display-name=Lucky').notice, { type: 'payforward', recipient: 'Lucky', system: '' })
  // Events the app doesn't name keep Twitch's words.
  assert.deepEqual(notice('id=n8;login=fan;msg-id=charitydonation;system-msg=Fan\\sdonated').notice, { type: 'other', system: 'Fan donated' })
  const announcement = parseTwitchUserNotice('@id=n9;login=mod;msg-id=announcement;msg-param-color=GREEN :tmi.twitch.tv USERNOTICE #example :Be nice')
  assert.equal(announcement.text, 'Be nice')
  assert.deepEqual(announcement.notice, { type: 'announcement', color: 'green', system: '' })
  assert.equal(notice('id=n10;login=mod;msg-id=announcement;msg-param-color=<script>').notice.color, 'primary')
  // In a shared chat, the other channels' notices name their event and badges separately.
  const shared = notice('badges=;id=n11;login=fan;msg-id=sharedchatnotice;room-id=111;source-badges=vip/1;source-id=o11;source-msg-id=raid;source-room-id=222;msg-param-viewerCount=9')
  assert.deepEqual(shared.notice, { type: 'raid', viewers: 9, system: '' })
  assert.equal(shared.sourceRoomId, '222')
  assert.equal(shared.sourceId, 'o11')
  assert.deepEqual(shared.badges, ['vip/1'])
  // Chat text that only reads like a notice is none.
  assert.equal(parseTwitchUserNotice('@id=1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :USERNOTICE #example'), null)
})

test('finds the links, mentions, and cheers in chat messages', () => {
  const cheermotes = parseTwitchCheermotes({
    data: {
      cheerConfig: { groups: [{ templateURL: 'https://d3aqoihi2n8ty8.cloudfront.net/actions/PREFIX/BACKGROUND/ANIMATION/TIER/SCALE.EXTENSION', nodes: [{ prefix: 'Cheer', tiers: [{ bits: 1 }, { bits: 100 }, { bits: 1000 }] }] }] },
      // Images only load from Twitch.
      user: { cheer: { cheerGroups: [{ templateURL: 'https://tracker.example/PREFIX', nodes: [{ prefix: 'Tracker', tiers: [{ bits: 1 }] }] }] } }
    }
  })
  assert.deepEqual([...cheermotes.keys()], ['cheer'])
  const parts = splitTwitchMessageText(null, 'see twitch.tv/example, @Friend_1 Cheer150 Tracker5 javascript:alert(1)', { cheermotes, images: true, dark: true })
  assert.deepEqual(parts, [
    { type: 'text', text: 'see ' },
    { type: 'link', text: 'twitch.tv/example', href: 'https://twitch.tv/example' },
    { type: 'text', text: ', ' },
    { type: 'mention', text: '@Friend_1', login: 'friend_1' },
    { type: 'text', text: ' ' },
    {
      type: 'cheer',
      text: 'Cheer150',
      bits: 150,
      color: '#9c3ee8',
      image: {
        src: 'https://d3aqoihi2n8ty8.cloudfront.net/actions/cheer/dark/animated/100/1.gif',
        srcset: 'https://d3aqoihi2n8ty8.cloudfront.net/actions/cheer/dark/animated/100/2.gif 2x, https://d3aqoihi2n8ty8.cloudfront.net/actions/cheer/dark/animated/100/4.gif 4x'
      }
    },
    { type: 'text', text: ' Tracker5 javascript:alert(1)' }
  ])
  // Without Bits, words like cheers are text, and a message that is only text stays so.
  assert.equal(splitTwitchMessageText(null, 'Cheer100 e.g. this', null), null)
  // Other schemes stay text instead of turning into web links.
  assert.equal(splitTwitchMessageText(null, 'get ftp://example.com/file', null), null)
  // The text between emotes splits too, and emails mention no one.
  const emote = { type: 'emote', emote: { name: 'Kappa', src: '', srcset: '' }, overlays: [] }
  assert.deepEqual(splitTwitchMessageText([emote, { type: 'text', text: ' hi @you a@b.c' }], 'Kappa hi @you a@b.c', null), [
    emote,
    { type: 'text', text: ' hi ' },
    { type: 'mention', text: '@you', login: 'you' },
    { type: 'text', text: ' a@b.c' }
  ])
})

test('reads the profile a chat user card shows, and the colors /color takes', () => {
  assert.deepEqual(parseTwitchChatUser({
    data: { user: { id: '123', login: 'Viewer', displayName: 'Viewer', createdAt: '2020-01-02T03:04:05Z', profileImageURL: 'https://tracker.example/a.png', follow: { followedAt: '2024-05-06T00:00:00Z' } } }
  }), { id: '123', login: 'viewer', name: 'Viewer', avatar: null, createdAt: Date.parse('2020-01-02T03:04:05Z'), followedAt: Date.parse('2024-05-06T00:00:00Z') })
  assert.equal(parseTwitchChatUser({ data: { user: null } }), null)
  assert.throws(() => parseTwitchChatUser({ errors: [{ message: 'failed' }] }))
  assert.equal(parseTwitchChatColor('HotPink'), '#FF69B4')
  assert.equal(parseTwitchChatColor('1e90ff'), '#1E90FF')
  assert.equal(parseTwitchChatColor('#12345'), null)
  assert.equal(parseTwitchChatColor('rainbow'), null)
})
