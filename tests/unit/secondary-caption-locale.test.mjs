import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { mountComposable } from '../helpers/mount-component.mjs'

const GERMAN = { url: 'https://captions.example/de', label: 'German', language: 'de', mimeType: 'text/vtt' }

/**
 * Players share the module state, like instances of the component. The settings
 * store commits a setting only once its write has finished, and skips the commit
 * when a newer value has been queued in the meantime.
 */
async function fixture (storedLocale) {
  const writes = []
  let latest = null
  const store = {
    getters: { get getSecondaryCaptionLocale () { return storedLocale } },
    dispatch: (action, value) => new Promise(resolve => {
      const write = () => {
        if (latest === write) storedLocale = value
        resolve()
      }
      latest = write
      writes.push(write)
    })
  }
  const { useSecondaryCaptions } = await loadModule('src/renderer/components/FtShakaVideoPlayer/opentubex/useSecondaryCaptions.js', {
    store,
    fetch: () => new Promise(() => {}),
    getSubtitleRequestUrl: async url => url,
  })
  return {
    createPlayer: () => mountComposable(() => useSecondaryCaptions({
      container: { value: null },
      getCaptionTimingOffset: () => 0,
      getPlayer: () => ({ getTextTracks: () => [{ active: true, language: 'en', label: 'English' }], isLive: () => false }),
      props: { captions: [GERMAN] },
      video: { value: null },
    })).bindings,
    stored: () => storedLocale,
    async finishWrites (count = writes.length) {
      for (const write of writes.splice(0, count)) write()
      await new Promise(resolve => setImmediate(resolve))
    }
  }
}

test('secondary captions turned off stay off while the setting is still being written', async () => {
  const settings = await fixture('de')
  const captions = settings.createPlayer()
  captions.restoreSecondaryCaption()
  assert.equal(captions.getSecondaryCaption()?.language, 'de')

  await captions.selectSecondaryCaption(null)
  assert.equal(captions.getSecondaryCaption(), null)
  // Toggling the main captions fires text track changes before the write has finished
  captions.restoreSecondaryCaption()
  assert.equal(captions.getSecondaryCaption(), null)

  await settings.finishWrites()
  assert.equal(settings.stored(), '')
  captions.restoreSecondaryCaption()
  assert.equal(captions.getSecondaryCaption(), null)
})

test('a player that replaces another one keeps a choice that is still being written', async () => {
  const settings = await fixture('de')
  const previous = settings.createPlayer()
  previous.restoreSecondaryCaption()
  await previous.selectSecondaryCaption(null)

  const replacement = settings.createPlayer()
  replacement.restoreSecondaryCaption()
  assert.equal(replacement.getSecondaryCaption(), null)

  await settings.finishWrites()
  replacement.restoreSecondaryCaption()
  assert.equal(replacement.getSecondaryCaption(), null)
})

test('an earlier write of the same choice settling first does not end a later pending pick', async () => {
  const settings = await fixture('de')
  const captions = settings.createPlayer()
  await captions.selectSecondaryCaption(null)
  // Loading the picked captions never finishes here, like a slow network
  captions.selectSecondaryCaption(GERMAN)
  await captions.selectSecondaryCaption(null)

  // The first "off" write settles, but the store skips its commit as newer picks are queued
  await settings.finishWrites(1)
  assert.equal(settings.stored(), 'de')
  captions.restoreSecondaryCaption()
  assert.equal(captions.getSecondaryCaption(), null)

  await settings.finishWrites()
  assert.equal(settings.stored(), '')
  captions.restoreSecondaryCaption()
  assert.equal(captions.getSecondaryCaption(), null)
})

test('a language picked again before its write finished is restored and remembered', async () => {
  const settings = await fixture('de')
  const captions = settings.createPlayer()
  await captions.selectSecondaryCaption(null)
  // Loading the picked captions never finishes here, like a slow network
  captions.selectSecondaryCaption(GERMAN)
  await captions.selectSecondaryCaption(null)
  captions.restoreSecondaryCaption()
  assert.equal(captions.getSecondaryCaption(), null)

  captions.selectSecondaryCaption(GERMAN)
  await settings.finishWrites()
  assert.equal(settings.stored(), 'de')
  captions.restoreSecondaryCaption()
  assert.equal(captions.getSecondaryCaption()?.language, 'de')
})
