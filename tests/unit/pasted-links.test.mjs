import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import { isYouTubeHostname } from '../../src/youTubeHostname.js'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const checkYoutubeChannelId = id => /^UC[\w-]{22}$/.test(id)

/** The real code of a function, without the store and router that the rest of its file loads. */
function loadFunction(path, startText, endText, scope = {}) {
  const source = readFileSync(path, 'utf8')
  const start = source.indexOf(startText)
  const end = source.indexOf(endText, start) + endText.length
  assert.ok(start >= 0 && end > start, `Update the harness after changing ${startText}`)
  const code = source.slice(start, end).trim().replace(/^export /, '').replace(/,$/, '')
  return compileFunction(startText.startsWith('export') ? `return (${code})` : `return ({ ${code} }).getYoutubeUrlInfo`, Object.keys(scope))(...Object.values(scope))
}
const getVideoParamsFromUrl = loadFunction('src/renderer/helpers/utils.js', 'export function getVideoParamsFromUrl(', '\n}\n')
const getYoutubeUrlInfo = loadFunction('src/renderer/store/modules/utils.js', '  async getYoutubeUrlInfo(', '\n  },\n', {
  CHANNEL_HANDLE_REGEX: /^@[\w.-]+$/, checkYoutubeChannelId, getVideoParamsFromUrl, isYouTubeHostname,
})
const getUrlInfo = url => getYoutubeUrlInfo({
  rootState: { settings: {} }, getters: {}, rootGetters: { getBackendPreference: 'local' },
}, url)

const [{ extractPastedLinks }] = await importWithStubs([sourceUrl('src/renderer/helpers/pastedLinks.js')], {
  [sourceUrl('src/renderer/helpers/channels.js')]: { checkYoutubeChannelId },
})
const extract = async text => (await extractPastedLinks(text, getUrlInfo, 'https://invidious.example'))
  .map(({ type, id }) => `${type} ${id}`)

test('finds each linked video once in pasted text, also in links whose line breaks were dropped', async () => {
  const text = 'Watch these: https://youtu.be/AAAAAAAAAAA, (https://www.youtube.com/watch?v=BBBBBBBBBBB&t=10s) ' +
    'https://example.com/page https://youtu.be/AAAAAAAAAAA?si=share ' +
    'https://www.youtube.com/shorts/CCCCCCCCCCChttps://m.youtube.com/watch?v=DDDDDDDDDDD.'

  assert.deepEqual(await extract(text), ['video AAAAAAAAAAA', 'video BBBBBBBBBBB', 'video CCCCCCCCCCC', 'video DDDDDDDDDDD'])
})

test('finds playlists, channels and hashtags, but not the pages other sites have at the same paths', async () => {
  const channelId = 'UCaaaaaaaaaaaaaaaaaaaaaa'
  const text = `https://www.youtube.com/playlist?list=PLaaaaaaaaaahttps://www.youtube.com/channel/${channelId}/videos ` +
    'https://www.youtube.com/@Some.Handle https://www.youtube.com/@some.handle (https://www.youtube.com/@ユーザー) ' +
    'https://www.youtube.com/hashtag/Music https://www.youtube.com/hashtag/music https://www.youtube.com/hashtag/100% ' +
    `https://invidious.example/@other https://yewtu.example/channel/${channelId.replaceAll('a', 'b')} ` +
    `https://www.youtube.com/channel/${channelId.replaceAll('a', 'A')} https://social.example/playlist?list=summer ` +
    `https://www.youtube.com/playlist?list=../channels/x ftp://social.example/@person https://social.example/@person?x=${'x'.repeat(8192)} ` +
    'https://social.example/@person https://social.example/hashtag/music https://www.youtube.com/watch?v=AAAAAAAAAAA&list=PLbbbbbbbbbb'

  assert.deepEqual(await extract(text), [
    'playlist PLaaaaaaaaaa',
    `channel ${channelId}`,
    'channel @Some.Handle',
    `channel ${encodeURI('@ユーザー')}`,
    'hashtag music',
    'hashtag 100%',
    'channel @other',
    `channel ${channelId.replaceAll('a', 'b')}`,
    `channel ${channelId.replaceAll('a', 'A')}`,
    'video AAAAAAAAAAA',
  ])
})

test('leaves the links inside another link to it', async () => {
  const text = 'https://www.youtube.com/playlist?list=PLaaaaaaaaaa&from=https://youtu.be/AAAAAAAAAAA+https://youtu.be/BBBBBBBBBBB'
  assert.deepEqual(await extract(text), ['playlist PLaaaaaaaaaa'])
  assert.equal((await getUrlInfo(text)).query.from, 'https://youtu.be/AAAAAAAAAAA https://youtu.be/BBBBBBBBBBB')
  // The padding of an encoded value ends the link
  assert.deepEqual(await extract('https://youtu.be/AAAAAAAAAAA?pp=eA==https://youtu.be/BBBBBBBBBBB'), ['video AAAAAAAAAAA', 'video BBBBBBBBBBB'])
})

test('keeps links as they were pasted', async () => {
  const links = await extractPastedLinks('youtube.com/playlist?list=PLaaaaaaaaaa, https://youtu.be/AAAAAAAAAAA?si=share', getUrlInfo, '')
  assert.deepEqual(links.map(link => link.text), ['youtube.com/playlist?list=PLaaaaaaaaaa', 'https://youtu.be/AAAAAAAAAAA?si=share'])
})

test('opens the first of several pasted links instead of parsing them as one', async () => {
  const link = 'https://www.youtube.com/playlist?list=PLaaaaaaaaaa'
  for (const text of [`${link} ${link}b`, `${link}${link}b`]) {
    const { urlType, playlistId } = await getUrlInfo(text)
    assert.deepEqual({ urlType, playlistId }, { urlType: 'playlist', playlistId: 'PLaaaaaaaaaa' })
  }
})
