import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
const LABELS = {
  6161: [
    { videoID: 'aa-1', segments: [{ UUID: 'sponsor-1', category: 'sponsor', actionType: 'full', segment: [0, 0], votes: 3, locked: 0, videoDuration: 100 }] },
    { videoID: 'aa-2', segments: [] },
  ],
}

async function loadSponsorBlock({ failures = 0 } = {}) {
  const requests = []
  const digests = []
  const { getSponsorBlockVideoLabel, deArrowData } = await loadModule('src/renderer/helpers/sponsorblock.js', {
    store: { getters: { getSponsorBlockUrl: 'https://sponsor.test' } },
    console: { error() {} },
    crypto: {
      subtle: {
        // The first two characters stand in for the SHA-256 prefix so the test controls collisions.
        async digest(_algorithm, data) {
          const videoId = new TextDecoder().decode(data)
          digests.push(videoId)
          return Uint8Array.from([videoId.charCodeAt(0), videoId.charCodeAt(1)]).buffer
        },
      },
    },
    async fetch(url) {
      requests.push(url)
      if (failures-- > 0) return { status: 500, ok: false, text: async () => 'unavailable', json: async () => ({ message: 'unavailable' }) }
      const prefix = url.slice(url.lastIndexOf('/') + 1)
      if (url.includes('/api/videoLabels/')) {
        return LABELS[prefix] ? { status: 200, ok: true, json: async () => LABELS[prefix] } : { status: 404, ok: false }
      }
      return { status: 200, ok: true, json: async () => ({ 'aa-1': { titles: [], thumbnails: [] } }) }
    },
  })
  return { getSponsorBlockVideoLabel, deArrowData, requests, digests }
}

test('cards sharing a hash prefix share one request and one digest per video, and remounts reuse it', async () => {
  const sponsorBlock = await loadSponsorBlock()
  const [first, second, duplicate] = await Promise.all([
    sponsorBlock.getSponsorBlockVideoLabel('aa-1'),
    sponsorBlock.getSponsorBlockVideoLabel('aa-2'),
    sponsorBlock.getSponsorBlockVideoLabel('aa-1'),
  ])
  assert.equal(first.UUID, 'sponsor-1')
  assert.equal(second, null)
  assert.equal(duplicate, first)
  assert.deepEqual(sponsorBlock.requests, ['https://sponsor.test/api/videoLabels/6161'])

  assert.equal(await sponsorBlock.getSponsorBlockVideoLabel('aa-2'), null)
  assert.equal(sponsorBlock.requests.length, 1, 'remounted cards must reuse the prefix response')

  assert.deepEqual(await sponsorBlock.deArrowData('aa-1'), { titles: [], thumbnails: [] })
  assert.equal(sponsorBlock.requests.at(-1), 'https://sponsor.test/api/branding/6161')
  assert.deepEqual(sponsorBlock.digests, ['aa-1', 'aa-2'], 'DeArrow must reuse the SponsorBlock digest')

  assert.equal(await sponsorBlock.getSponsorBlockVideoLabel('bb-1'), null)
  assert.equal(sponsorBlock.requests.length, 3)
})

test('a failed prefix request is retried by the next lookup', async () => {
  const sponsorBlock = await loadSponsorBlock({ failures: 1 })
  await assert.rejects(sponsorBlock.getSponsorBlockVideoLabel('aa-1'))
  assert.equal((await sponsorBlock.getSponsorBlockVideoLabel('aa-1')).UUID, 'sponsor-1')
  assert.equal(sponsorBlock.requests.length, 2)
})

test('a failed DeArrow request rejects instead of reporting no branding', async () => {
  const sponsorBlock = await loadSponsorBlock({ failures: 1 })
  await assert.rejects(sponsorBlock.deArrowData('aa-1'))
  assert.deepEqual(await sponsorBlock.deArrowData('aa-1'), { titles: [], thumbnails: [] })
})

test('a lookup waiting for an unreachable server ends once no card needs it, and later cards start a new one', async t => {
  const signals = []
  let unreachable = false
  const connectionEvents = new EventTarget()
  const { getSponsorBlockVideoLabel } = await loadModule('src/renderer/helpers/sponsorblock.js', {
    store: { getters: { getSponsorBlockUrl: 'https://sponsor.test' } },
    getWaitingOrigins: () => unreachable ? ['https://sponsor.test'] : [],
    connectionEvents,
    fetch(_url, { signal }) {
      signals.push(signal)
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    },
  })
  // Each lookup hashes the video ID first
  const started = count => t.waitFor(() => assert.equal(signals.length, count), { interval: 5, timeout: 10_000 })
  const healthy = new AbortController()
  const abandoned = assert.rejects(getSponsorBlockVideoLabel('bb-1', healthy.signal), { name: 'AbortError' })
  await started(1)
  healthy.abort()
  await abandoned
  const [abandonedSignal] = signals.splice(0)
  assert.equal(abandonedSignal.aborted, false, 'a reachable server still answers for the cache')

  unreachable = true
  connectionEvents.dispatchEvent(new Event('waiting'))
  assert.equal(abandonedSignal.aborted, true, 'no card is left when its server turns out to be unreachable')

  const cards = [new AbortController(), new AbortController()]
  const lookups = cards.map(card => assert.rejects(getSponsorBlockVideoLabel('aa-1', card.signal), { name: 'AbortError' }))
  await started(1)

  cards[0].abort()
  await lookups[0]
  assert.deepEqual(signals.map(signal => signal.aborted), [false], 'the other card still needs the label')

  cards[1].abort()
  // A card that replaces the last one at once must not get its aborted request
  getSponsorBlockVideoLabel('aa-1', new AbortController().signal)
  await lookups[1]
  await started(2)
  assert.deepEqual(signals.map(signal => signal.aborted), [true, false])
})
