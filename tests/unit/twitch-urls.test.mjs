import assert from 'node:assert/strict'
import test from 'node:test'

import { getTwitchChatTarget, isTwitchSitePage, parseTwitchChannelLogin, parseTwitchVodId } from '../../src/twitchUrls.js'

test('reads channel logins from names and channel addresses only', () => {
  assert.equal(parseTwitchChannelLogin(' @Streamer_1 '), 'streamer_1')
  assert.equal(parseTwitchChannelLogin('twitch.tv/Streamer'), 'streamer')
  assert.equal(parseTwitchChannelLogin('https://www.twitch.tv/streamer/videos?filter=archives'), 'streamer')
  assert.equal(parseTwitchChannelLogin('https://m.twitch.tv/streamer'), 'streamer')
  // Older accounts have logins shorter than the 4 characters Twitch asks for now
  assert.equal(parseTwitchChannelLogin('https://www.twitch.tv/ab'), 'ab')
  assert.equal(parseTwitchChannelLogin(`https://www.twitch.tv/${'a'.repeat(26)}`), null)
  assert.equal(parseTwitchChannelLogin('https://www.twitch.tv/videos/12345'), null)
  assert.equal(parseTwitchChannelLogin('https://www.twitch.tv/directory'), null)
  assert.equal(parseTwitchChannelLogin('https://twitch.tv.example.test/streamer'), null)
  assert.equal(parseTwitchChannelLogin('https://user:pass@www.twitch.tv/streamer'), null)
  assert.equal(parseTwitchChannelLogin('twitch.tv:8443/streamer'), null)
  assert.equal(parseTwitchChannelLogin('not a channel'), null)
})

// Android hands these to the browser, since its link filters can't tell them from channels
test('tells Twitch pages from channels, videos and clips', () => {
  assert.equal(isTwitchSitePage('https://www.twitch.tv/Directory/category/example'), true)
  assert.equal(isTwitchSitePage('https://www.twitch.tv/embed/example/chat?parent=example.org'), true)
  assert.equal(isTwitchSitePage('https://www.twitch.tv/not.a.login'), true)
  assert.equal(isTwitchSitePage('https://www.twitch.tv/example'), false)
  assert.equal(isTwitchSitePage('https://www.twitch.tv/videos/12345'), false)
  assert.equal(isTwitchSitePage('https://www.twitch.tv/example/clip/AwkwardSlug'), false)
  assert.equal(isTwitchSitePage('https://clips.twitch.tv/AwkwardSlug'), false)
  assert.equal(isTwitchSitePage('https://soundcloud.com/example'), false)
})

test('reads the IDs of video pages only', () => {
  assert.equal(parseTwitchVodId('https://www.twitch.tv/videos/12345?t=1h'), '12345')
  assert.equal(parseTwitchVodId('https://m.twitch.tv/videos/12345/'), '12345')
  assert.equal(parseTwitchVodId('https://www.twitch.tv/example'), null)
  assert.equal(parseTwitchVodId('https://www.twitch.tv/videos/12345/comments'), null)
  assert.equal(parseTwitchVodId(`https://www.twitch.tv/videos/${'1'.repeat(21)}`), null)
  assert.equal(parseTwitchVodId('https://twitch.tv.evil.example/videos/12345'), null)
})

test('finds the chat of the channels that the feed follows and of their videos', () => {
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/Example_1', true), { type: 'live', id: 'example_1' })
  assert.deepEqual(getTwitchChatTarget('https://www.twitch.tv/videos/12345', false), { type: 'replay', id: '12345' })
  // Every login that the feed follows has a chat, the short ones of older accounts too
  const login = parseTwitchChannelLogin('https://go.twitch.tv/ab')
  assert.deepEqual(getTwitchChatTarget(`https://go.twitch.tv/${login}`, true), { type: 'live', id: login })
  assert.equal(getTwitchChatTarget('https://www.twitch.tv/Example_1', false), null)
  assert.equal(getTwitchChatTarget('https://twitch.tv.evil.test/Example_1', true), null)
  assert.equal(getTwitchChatTarget('https://www.twitch.tv/Example_1/clip/Foo', true), null)
  // Twitch's own pages aren't channels, also while yt-dlp calls a page live
  assert.equal(getTwitchChatTarget('https://www.twitch.tv/directory', true), null)
})
