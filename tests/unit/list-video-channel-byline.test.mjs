import assert from 'node:assert/strict'
import test from 'node:test'
import { setUpListVideo } from '../helpers/list-video.mjs'
import { loadModule } from '../helpers/load-module.mjs'

async function clickByline({ electron, event, channels = [{ id: 'UC-one', name: 'Zach and Michelle' }] }) {
  const opened = []
  const { openChannelByline, showCollaboratorsPrompt } = await setUpListVideo({
    process: { env: { IS_ELECTRON: electron } },
    id: { value: 'video' },
    getVideoChannels: async () => channels,
    openInternalPath: options => opened.push(options),
    isUnloadedBackgroundTabClick: () => false,
  })
  await openChannelByline(event)
  return { opened, prompt: showCollaboratorsPrompt.value }
}

const middleClick = { type: 'auxclick', button: 1, shiftKey: false }

test('middle-clicking a byline that resolves to one channel opens a background tab in Electron', async () => {
  const { opened, prompt } = await clickByline({ electron: true, event: middleClick })
  assert.equal(prompt, false)
  assert.equal(opened.length, 1)
  assert.equal(opened[0].path, '/channel/UC-one')
  assert.equal(opened[0].doCreateNewTab, true)
  assert.equal(opened[0].makeActive, false)
})

test('middle-clicking a byline that resolves to one channel never navigates the current tab outside Electron', async () => {
  const { opened, prompt } = await clickByline({ electron: false, event: middleClick })
  assert.deepEqual(opened, [])
  assert.equal(prompt, true)
})

/**
 * @param {string} backend
 * @param {boolean} fallback
 */
async function lookUpChannels(backend, fallback = false) {
  const calls = []
  const { requestWithFallback } = await loadModule('src/renderer/helpers/api/fallback.js', {
    process: { env: { SUPPORTS_LOCAL_API: true } },
    showInvidiousFallbackToast() {},
    createFailOverSignal: () => ({ release() {} }),
  })
  const { getVideoChannels } = await setUpListVideo({
    store: { getters: { getBackendPreference: backend, getBackendFallback: fallback } },
    requestWithFallback,
    getLocalVideoChannels: async id => { calls.push(`local ${id}`); return [{ id: 'UC-local', name: 'Local' }] },
    invidiousGetVideoInformation: async id => {
      calls.push(`invidious ${id}`)
      return { author: 'Creator', authorId: 'UC-creator', authorThumbnails: [{ url: 'https://images.test/small.jpg' }, { url: 'https://images.test/large.jpg' }] }
    }
  })
  return { channels: await getVideoChannels('video'), calls }
}

test('bylines look channels up with the local API only when it is the preferred backend', async () => {
  assert.deepEqual((await lookUpChannels('local')).calls, ['local video'])

  for (const backend of ['invidious', 'yattee']) {
    const { channels, calls } = await lookUpChannels(backend, true)
    assert.deepEqual(calls, ['invidious video'], `${backend} must not contact YouTube directly`)
    assert.deepEqual(channels, [{ id: 'UC-creator', name: 'Creator', thumbnail: 'https://images.test/large.jpg', subtitle: '' }])
  }
})
