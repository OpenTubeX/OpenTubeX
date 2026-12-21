import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { computed, ref } from 'vue'
import { appendTimestamp, getInvidiousVideoUrl, getYoutubeVideoShareUrl, takeTimestamp } from '../../src/renderer/helpers/share.js'

test('chapter timestamp is placed before an external URL fragment', () => {
  assert.equal(appendTimestamp('https://media.example/watch?id=123#details', 42), 'https://media.example/watch?id=123&t=42#details')
  assert.equal(appendTimestamp('https://media.example/watch#details?tab=1', 42), 'https://media.example/watch?t=42#details?tab=1')
})

test('timestamp links name the moment the way each site does', () => {
  assert.equal(appendTimestamp('https://www.twitch.tv/videos/123?t=5s', 3723), 'https://www.twitch.tv/videos/123?t=1h2m3s')
  assert.equal(appendTimestamp('https://soundcloud.com/artist/track', 83), 'https://soundcloud.com/artist/track#t=1:23')
  assert.equal(appendTimestamp('https://rumble.com/v1-title.html?e9s=src', 42), 'https://rumble.com/v1-title.html?e9s=src&start=42')
  assert.equal(appendTimestamp('https://media.ccc.de/v/talk#l=eng&t=10', 42), 'https://media.ccc.de/v/talk#l=eng&t=42')
  assert.equal(appendTimestamp('https://tube.example/w/9c9de5e8-0a1e-484a-b099-e80766180a6d', 42), 'https://tube.example/w/9c9de5e8-0a1e-484a-b099-e80766180a6d?start=42')
  // Media files, such as podcast episodes
  assert.equal(appendTimestamp('https://cdn.example/episode.mp3?token=1', 42), 'https://cdn.example/episode.mp3?token=1#t=42')
})

test('links of other sites open at the moment they name, which leaves the link', () => {
  for (const url of [
    'https://www.twitch.tv/videos/123',
    'https://soundcloud.com/artist/track',
    'https://rumble.com/v1-title.html?e9s=src',
    'https://www.dailymotion.com/video/x8abc',
    'https://media.ccc.de/v/talk#l=eng',
    'https://tube.example/w/9c9de5e8-0a1e-484a-b099-e80766180a6d',
    'https://odysee.com/@channel:1/video:2',
    'https://cdn.example/episode.mp3?token=1',
  ]) {
    assert.deepEqual(takeTimestamp(appendTimestamp(url, 3723)), { url, seconds: 3723 }, url)
  }
  assert.deepEqual(takeTimestamp('https://www.twitch.tv/videos/123?t=90s&filter=all&t=10s'), { url: 'https://www.twitch.tv/videos/123?filter=all', seconds: 90 })
  assert.deepEqual(takeTimestamp('https://cdn.example/episode.mp3#t=npt:12.5,20'), { url: 'https://cdn.example/episode.mp3', seconds: 12.5 })
  assert.equal(takeTimestamp('https://www.twitch.tv/videos/123'), null)
  // Elsewhere the parameter can mean something else
  assert.equal(takeTimestamp('https://media.example/watch?id=123&t=42'), null)
  assert.equal(takeTimestamp('https://rumble.com/v1-title.html?start=soon'), null)
})

const shareComponent = readFileSync(new URL('../../src/renderer/components/FtShareButton/FtShareButton.vue', import.meta.url), 'utf8')
const setup = shareComponent.match(/<script setup>([\s\S]*?)<\/script>/)[1]
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')

function createShareActions(props = {}, userPlaylist = null) {
  const calls = []
  const bindings = {
    computed,
    ref,
    useId: () => 'share',
    useTemplateRef: () => ({ value: { hideDropdown: () => calls.push('close') } }),
    useI18n: () => ({ t: key => key }),
    defineProps: () => ({ shareTargetType: 'Video', id: 'video123', playlistId: '', getTimestamp: () => 42, ...props }),
    store: {
      getters: {
        getCurrentInvidiousInstanceUrl: 'https://invidious.example',
        getPlaylist: () => userPlaylist,
      }
    },
    appendTimestamp,
    getInvidiousVideoUrl,
    getYoutubeVideoShareUrl,
    shareLink: url => { calls.push(url) },
    platformShare: { isSupported: true, shareLink: url => { calls.push(url) } },
    process: { env: { IS_CAPACITOR: true } },
  }
  const actions = new Function(...Object.keys(bindings), `${setup}\nreturn { shareYoutube, shareInvidious, updateIncludeTimestamp }`)(...Object.values(bindings))
  return { ...actions, calls }
}

test('share panel closes and sends the public URL with the selected timestamp and playlist', () => {
  const actions = createShareActions({ playlistId: 'PL123' })
  actions.shareYoutube()
  actions.updateIncludeTimestamp()
  actions.shareYoutube()
  actions.shareInvidious()
  assert.deepEqual(actions.calls, [
    'close', 'https://youtu.be/video123?list=PL123',
    'close', 'https://youtu.be/video123?list=PL123&t=42',
    'close', 'https://invidious.example/watch?v=video123&list=PL123&t=42',
  ])
})

test('native sharing excludes local playlist IDs', () => {
  const actions = createShareActions({ playlistId: 'private-playlist' }, { id: 'private-playlist' })
  actions.shareYoutube()
  actions.shareInvidious()
  assert.deepEqual(actions.calls, [
    'close', 'https://youtu.be/video123',
    'close', 'https://invidious.example/watch?v=video123',
  ])
})

for (const [type, youtubePath, invidiousPath] of [
  ['Channel', 'www.youtube.com/channel/id123', 'channel/id123'],
  ['Playlist', 'youtube.com/playlist?list=id123', 'playlist?list=id123'],
]) {
  test(`native sharing preserves ${type} URLs without a timestamp`, () => {
    const actions = createShareActions({ shareTargetType: type, id: 'id123', getTimestamp: null })
    actions.updateIncludeTimestamp()
    actions.shareYoutube()
    actions.shareInvidious()
    assert.deepEqual(actions.calls, [
      'close', `https://${youtubePath}`,
      'close', `https://invidious.example/${invidiousPath}`,
    ])
  })
}

test('long-press sharing captures the public URL before dismissing the menu', async () => {
  const menu = readFileSync(new URL('../../src/renderer/components/FtMobileContextMenu/FtMobileContextMenu.vue', import.meta.url), 'utf8')
  const handler = menu.match(/async function shareMobileContextLink\(\) \{[\s\S]*?\n\}/)[0]
  const calls = []
  const url = ref('https://youtu.be/video123?t=42')
  const shareLink = async link => { calls.push(link) }
  const run = new Function('mobileContextLinkCopyUrl', 'closeMobileLinkActions', 'shareLink', 'share', `${handler}\nreturn shareMobileContextLink`)(
    url,
    () => { calls.push('close'); url.value = null },
    shareLink,
    { isSupported: true, shareLink }
  )
  await run()
  await run()
  assert.deepEqual(calls, ['close', 'https://youtu.be/video123?t=42'])
})
