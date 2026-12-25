import assert from 'node:assert/strict'
import test from 'node:test'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function createTooltip() {
  const thumbnailTime = { textContent: '0:22 · Chapter' }
  const state = { mostReplayed: true, sponsorBlockLabel: '' }
  const { updateSeekBarTooltip } = await runPlayerComposables(['useSeekBarPreview'], {
    isLive: { value: false },
    props: { popularityMarkers: [] },
    isMostReplayed: () => state.mostReplayed,
    getSponsorBlockSeekBarTooltipLabel: () => state.sponsorBlockLabel,
    t: () => 'Most replayed',
  })
  return {
    state,
    thumbnailTime,
    update: () => updateSeekBarTooltip({ querySelector: () => thumbnailTime }, 22.6, 0.01),
  }
}

test('replaces and clears labels without Shaka rewriting the preview text', async () => {
  const { state, thumbnailTime, update } = await createTooltip()
  update()
  update()
  assert.equal(thumbnailTime.textContent, '0:22 · Chapter · Most replayed')

  state.mostReplayed = false
  state.sponsorBlockLabel = 'Sponsor'
  update()
  assert.equal(thumbnailTime.textContent, '0:22 · Chapter · Sponsor')

  state.sponsorBlockLabel = ''
  update()
  assert.equal(thumbnailTime.textContent, '0:22 · Chapter')
})
