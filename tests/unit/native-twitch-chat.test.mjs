import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { nextTick, shallowReactive } from 'vue'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const STREAM = 'https://www.twitch.tv/examplestreamer'

const { Capacitor } = globalThis
const { nativePromise } = Capacitor
Capacitor.PluginHeaders.push({
  name: 'YtDlp',
  methods: ['extract', 'cache', 'registerStreamRequests', 'info', 'configure', 'list'].map(name => ({ name, rtype: 'promise' })),
})
Capacitor.PluginHeaders.push({ name: 'AndroidHttp', methods: ['request', 'abort'].map(name => ({ name, rtype: 'promise' })) })
/** When Twitch answers with a playlist without ads for the first stream, once a test sets it. @type {Promise<void> | null} */
let adFreePlaylist = null
/** How often that playlist was read. */
let adFreeReads = 0
Capacitor.nativePromise = async (plugin, method, options) => {
  if (plugin === 'AndroidHttp') {
    if (adFreePlaylist && method === 'request') {
      const reply = (type, data) => ({ status: 200, headers: { 'content-type': type }, url: options.url, data })
      if (options.data?.includes('examplestreamer\\"') && options.data.includes('streamPlaybackAccessToken')) {
        await adFreePlaylist
        return reply('application/json', JSON.stringify({ data: { streamPlaybackAccessToken: { value: 'token', signature: 'signature' } } }))
      }
      if (options.url.startsWith('https://usher.ttvnw.net/')) return reply('application/x-mpegurl', '#EXTM3U\nhttps://video.example/adfree.m3u8\n')
      if (options.url.endsWith('/adfree.m3u8')) {
        adFreeReads++
        return reply('application/x-mpegurl', '#EXTM3U\n#EXTINF:2,live\nhttps://video.example/1.ts\n')
      }
    }
    const stream = { title: 'A new title', createdAt: '2026-01-01T00:00:00Z', viewersCount: 1234, game: { displayName: 'Example game', slug: 'example-game' } }
    return method === 'request' && options.data?.includes('user(login: $login) { id stream')
      ? { status: 200, headers: { 'content-type': 'application/json' }, url: options.url, data: JSON.stringify({ data: { user: { id: '1', stream } } }) }
      : { status: 404, headers: {}, url: options.url, data: '{}' }
  }
  if (plugin !== 'YtDlp') return nativePromise(plugin, method, options)
  if (method === 'info') return { ytDlp: { version: '2026.12.12' } }
  if (method !== 'extract') return {}
  return {
    stdout: JSON.stringify({
      title: 'examplestreamer (live)',
      description: 'An example stream',
      uploader: 'ExampleStreamer',
      webpage_url: STREAM,
      is_live: true,
      live_status: 'is_live',
      formats: [{ format_id: '720', url: 'https://video.example/live.m3u8', ext: 'mp4', protocol: 'm3u8_native', vcodec: 'avc1.64001f', acodec: 'mp4a.40.2', height: 720 }],
    }),
    stderr: '',
    incomplete: false,
  }
}
globalThis.fetch = async url => String(url).startsWith('https://video.example/')
  ? new Response('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,live\nhttps://video.example/1.ts\n', { headers: { 'content-type': 'application/x-mpegurl' } })
  : Response.json({}, { status: 404 })

/** Twitch's side of the connection. */
let socket = null
class ChatSocket extends EventTarget {
  static OPEN = 1
  readyState = 1
  sent = []

  constructor() {
    super()
    socket = this
    setImmediate(() => this.dispatchEvent(new Event('open')))
  }

  send(line) { this.sent.push(line.trim()) }
  close() { this.readyState = 3 }
  /** @param {string[]} lines */
  receive(...lines) { this.dispatchEvent(Object.assign(new Event('message'), { data: `${lines.join('\r\n')}\r\n` })) }
}
globalThis.WebSocket = ChatSocket

const { default: store } = await import('../../src/renderer/store/index.js')
const { MAX_LIVE_CHAT_ROWS } = await import('../../src/renderer/composables/useLiveChatList.js')
const { watchApi } = await import('../../src/nativeCore/api/watch.js')
const { mediaApi, mediaSlices } = await import('../../src/nativeCore/api/media.js')
const { useMessageFeed } = await import('../../src/nativeCore/media/chatMessages.js')
const { defineSlices } = await import('../../src/nativeCore/slices.js')
const { openSessions } = await import('../../src/nativeCore/watch/sessions.js')
defineSlices(mediaSlices)
store.commit('setEnableDownloads', false)
const core = await connectNativeCore(watchApi, mediaApi)

const said = (id, login, text, tags = '') =>
  `@badges=;color=#FF0000;display-name=${login};emotes=;id=${id};room-id=1;tmi-sent-ts=${Date.now()};user-id=5${tags} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #examplestreamer :${text}`

/** @param {(sessionId: string) => Promise<void>} [show] opens the chat on a phone */
async function openChat(show = sessionId => core.call('watch.openPanel', { sessionId, panel: 'chat' })) {
  const { sessionId } = await core.call('watch.open', { tabId: 'tab', route: `/external-media?${new URLSearchParams({ url: STREAM })}` })
  const page = () => mediaSlices['media.page']({ sessionId })
  await until(() => page()?.chat && !page().loading)
  await until(() => page().metrics.some(({ text }) => text === 'Example game'))
  assert.equal(page().title, 'A new title', 'Twitch knows the current title')
  assert.equal(socket, null, 'the chat of a phone waits until it opens')
  await show(sessionId)
  await until(() => socket?.sent.some(line => line.startsWith('JOIN')))
  const { messages } = await core.call('twitchChat.open', { sessionId, reader: 'page' })
  // The app applies the changes to the list that it has.
  const list = [...messages]
  let revision = 0
  const sync = () => {
    for (const { event, data } of core.events) {
      if (event !== 'twitchChat.changes' || data.revision <= revision) continue
      assert.equal(data.revision, revision + 1)
      revision = data.revision
      list.splice(0, data.drop)
      for (const message of data.update) list[list.findIndex(({ id }) => id === message.id)] = message
      list.push(...data.add)
      if (data.order) list.splice(0, list.length, ...data.order.map(id => list.find(message => message.id === id)))
    }
    return list
  }
  return { sessionId, sync, state: () => mediaSlices['twitchChat.state']({ sessionId }) }
}

afterEach(async () => {
  for (const { id } of openSessions()) await core.call('watch.close', { sessionId: id })
  core.events.length = 0
  socket = null
})

test('reads a chat, with replies, events and what moderators remove', async () => {
  const chat = await openChat()
  assert.ok(socket.sent.some(line => /^NICK justinfan\d{5}$/.test(line)), 'signed out, it reads anonymously')

  socket.receive(
    said('m1', 'first_viewer', 'Hello @examplestreamer, see https://example.com'),
    said('m2', 'second_viewer', '@first_viewer hi', ';reply-parent-msg-id=m1;reply-parent-user-login=first_viewer;reply-parent-display-name=first_viewer;reply-parent-msg-body=Hello;reply-thread-parent-msg-id=m1'),
    `@badges=;color=;display-name=third_viewer;emotes=;id=n1;login=third_viewer;msg-id=raid;msg-param-viewerCount=12;msg-param-displayName=third_viewer;msg-param-login=third_viewer;room-id=1;system-msg=raid;tmi-sent-ts=${Date.now()} :tmi.twitch.tv USERNOTICE #examplestreamer`,
  )
  await until(() => chat.sync().length === 3)
  const [first, second, raid] = chat.sync()
  assert.deepEqual(first.parts.map(part => part.type), ['text', 'mention', 'text', 'link'])
  assert.equal(second.reply.name, 'first_viewer')
  assert.deepEqual(second.parts, [{ type: 'text', text: 'hi' }], 'a reply leaves out the mention that starts it')
  assert.equal(raid.notice.user.login, 'third_viewer')

  socket.receive('@login=first_viewer;target-msg-id=m1 :tmi.twitch.tv CLEARMSG #examplestreamer :Hello')
  await until(() => chat.sync()[0].isDeleted)
  assert.equal(chat.sync()[1].reply.isDeleted, true)

  await core.call('twitchChat.openThread', { sessionId: chat.sessionId, id: 'm2' })
  assert.deepEqual(chat.state().thread.messages.map(message => message.id), ['m1', 'm2'])

  await core.call('twitchChat.openUser', { sessionId: chat.sessionId, login: 'second_viewer' })
  const user = await until(() => mediaSlices['twitchChat.user']({ sessionId: chat.sessionId }))
  assert.deepEqual(user.messages.map(message => message.id), ['m2'])

  socket.receive('@room-id=1 :tmi.twitch.tv CLEARCHAT #examplestreamer')
  await until(() => chat.sync().length === 0)
})

test('starts with the panel beside the fullscreen video', async () => {
  const chat = await openChat(sessionId => core.call('watch.dockPanel', { sessionId, panel: 'chat', open: true }))
  socket.receive(said('m1', 'viewer', 'beside the video'))
  await until(() => chat.sync().length === 1)
})

test('goes on for the page when the panel beside the fullscreen video closes', async () => {
  const chat = await openChat()
  const { sessionId } = chat
  await core.call('twitchChat.open', { sessionId, reader: 'fullscreen' })
  socket.receive(said('m1', 'viewer', 'for both'))
  await until(() => chat.sync().length === 1)
  await core.call('twitchChat.close', { sessionId, reader: 'fullscreen' })
  socket.receive(said('m2', 'viewer', 'for the page'))
  await until(() => chat.sync().length === 2)
})

test('keeps the end of a busy chat, and more of it while the user reads back', async () => {
  const chat = await openChat()
  const send = (from, count) => socket.receive(...Array.from({ length: count }, (_, index) => said(`b${from + index}`, 'viewer', `message ${from + index}`)))
  const sent = MAX_LIVE_CHAT_ROWS + 50
  send(0, sent)
  await until(() => chat.sync().length === MAX_LIVE_CHAT_ROWS)
  assert.equal(chat.sync()[0].id, 'b50')
  await core.call('twitchChat.follow', { sessionId: chat.sessionId, following: false })
  send(sent, 100)
  await until(() => chat.sync().at(-1).id === `b${sent + 99}`)
  assert.equal(chat.sync()[0].id, 'b50')
  await core.call('twitchChat.follow', { sessionId: chat.sessionId, following: true })
  await until(() => chat.sync().length === MAX_LIVE_CHAT_ROWS)
  assert.equal(chat.sync().at(-1).id, `b${sent + 99}`)
})

test('writes, answers and completes names as the signed-in account', async () => {
  store.commit('setTwitchAccount', { accessToken: 'exampletokenexampletoken123456', id: '9', login: 'example_account', name: 'Example_Account', signInId: 'sign-in' })
  try {
    const chat = await openChat()
    const { sessionId } = chat
    const composer = () => mediaSlices['twitchChat.composer']({ sessionId })
    assert.ok(socket.sent.includes('NICK example_account'))
    assert.equal(chat.state().account.joined, false)
    socket.receive('@badges=;color=#00FF00;display-name=Example_Account :tmi.twitch.tv USERSTATE #examplestreamer', said('m1', 'first_viewer', 'Hello'))
    await until(() => chat.state().account.joined && chat.sync().some(({ id }) => id === 'm1'))

    await core.call('twitchChat.type', { sessionId, text: 'Hi @fir', caret: 7 })
    assert.equal(composer().suggestions[0].name, 'first_viewer')
    await core.call('twitchChat.suggest', { sessionId, key: 'first_viewer' })
    assert.equal(composer().text, 'Hi @first_viewer ')
    const { revision } = composer()

    await core.call('twitchChat.reply', { sessionId, id: 'm1' })
    assert.equal(chat.state().reply.id, 'm1')
    await core.call('twitchChat.send', { sessionId })
    assert.ok(socket.sent.some(line => line.startsWith('@reply-parent-msg-id=m1 PRIVMSG #examplestreamer :@first_viewer Hi @first_viewer')))
    assert.equal(composer().text, '')
    assert.ok(composer().revision > revision, 'the app has to empty its message box')
    assert.equal(chat.state().reply, null)
    assert.ok(!chat.sync().some(({ login }) => login === 'example_account'), 'it shows once Twitch confirms it')

    socket.receive('@badges=;color=#00FF00;display-name=Example_Account;id=own1 :tmi.twitch.tv USERSTATE #examplestreamer')
    await until(() => chat.sync().some(({ id }) => id === 'own1'))

    // What was sent before comes back with the arrow keys of a keyboard.
    await core.call('twitchChat.recall', { sessionId, step: 1 })
    assert.equal(composer().text, 'Hi @first_viewer')
    await core.call('twitchChat.insertEmote', { sessionId, name: 'ExampleEmote' })
    assert.equal(composer().text, 'Hi @first_viewer ExampleEmote ')
  } finally {
    store.commit('setTwitchAccount', null)
  }
})

test('tells the app about messages that only changed places', async () => {
  const item = id => ({ message: { id, login: 'viewer', name: 'viewer' }, badges: [], showContent: true, text: id })
  const [first, second] = [item('m1'), item('m2')]
  const chat = shallowReactive({ renderedMessages: [first, second] })
  const feed = useMessageFeed(chat)
  const changes = []
  feed.open('page', change => changes.push(change))
  chat.renderedMessages = [second, first]
  await nextTick()
  assert.deepEqual(changes, [{ revision: 1, add: [], update: [], order: ['m2', 'm1'], drop: 0 }])
  chat.renderedMessages = [second, first]
  await nextTick()
  assert.equal(changes.length, 1)
})

test('a playlist without ads that arrives after the next stream loaded does not replace it', async t => {
  const answer = Promise.withResolvers()
  t.after(() => { adFreePlaylist = null })
  const { sessionId } = await core.call('watch.open', { tabId: 'tab', route: `/external-media?${new URLSearchParams({ url: STREAM })}` })
  const loads = () => core.events.filter(({ event, data }) => event === 'watch.player' && data.sessionId === sessionId && data.command === 'load').map(({ data }) => data)
  const [first] = await until(() => loads().length === 1 && loads())
  adFreePlaylist = answer.promise
  await core.call('watch.playerEvent', { sessionId, playerId: first.playerId, name: 'twitchAd' })
  await core.call('watch.navigate', { sessionId, route: `/external-media?${new URLSearchParams({ url: `${STREAM}2` })}` })
  await until(() => loads().length === 2)
  answer.resolve()
  await until(() => adFreeReads > 0)
  // Enough turns for the page to use the answer
  for (let turns = 0; turns < 50; turns++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(loads().length, 2)
})
