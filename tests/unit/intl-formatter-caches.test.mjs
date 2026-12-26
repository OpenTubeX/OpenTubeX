import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

/** Wraps one Intl constructor so the code can count how often it is constructed. */
function countingIntl(name) {
  const constructed = []
  const Counting = new Proxy(Intl[name], {
    construct: (target, args) => { constructed.push(args); return Reflect.construct(target, args) },
    apply: (target, _thisArg, args) => { constructed.push(args); return Reflect.construct(target, args) },
  })
  return { constructed, Intl: Object.create(Intl, { [name]: { value: Counting } }) }
}

test('formatNumber constructs at most one Intl.NumberFormat per locale and options', async () => {
  const counting = countingIntl('NumberFormat')
  const locale = { value: 'en-US' }
  const { formatNumber } = await loadModule('src/renderer/helpers/utils.js', {
    Intl: counting.Intl, i18n: { global: { locale } },
  }, { shallow: true })

  for (let index = 0; index < 200; index++) {
    assert.equal(formatNumber(1234), '1,234')
    assert.equal(formatNumber(14000, { notation: 'compact' }), '14K')
  }
  assert.equal(counting.constructed.length, 2)

  formatNumber(1.25, { notation: 'compact', maximumFractionDigits: 1 })
  formatNumber(1.25, { maximumFractionDigits: 1, notation: 'compact' })
  assert.equal(counting.constructed.length, 3, 'option key order must not create another formatter')

  locale.value = 'de-DE'
  assert.equal(formatNumber(1234), '1.234')
  assert.equal(counting.constructed.length, 4)
})

test('getLastCharacter keeps the last grapheme whole and reuses one Intl.Segmenter', async () => {
  const counting = countingIntl('Segmenter')
  const { getLastCharacter } = await loadModule('src/renderer/helpers/strings.js', { Intl: counting.Intl })

  for (let index = 0; index < 200; index++) {
    assert.equal(getLastCharacter('family 👨‍👩‍👧'), '👨‍👩‍👧')
    assert.equal(getLastCharacter('Café'), 'é')
    assert.equal(getLastCharacter(''), '')
  }
  assert.equal(counting.constructed.length, 1)
})

test('the audio track menu constructs Intl.DisplayNames once per rebuild', async () => {
  const counting = countingIntl('DisplayNames')
  class FakeElement {
    children = []
    classList = { add() {} }
    get firstChild() { return this.children[0] ?? null }
    appendChild(child) { this.children.push(child) }
    removeChild(child) { this.children.splice(this.children.indexOf(child), 1) }
    addEventListener() {}
    setAttribute() {}
    querySelector() { return null }
  }
  const backButton = new FakeElement()
  const menu = Object.assign(new FakeElement(), {
    querySelector: selector => selector === '.shaka-back-to-overflow-button' ? backButton : null,
    contains: () => false,
  })
  const { AudioTrackSelection } = await loadModule('src/renderer/components/FtShakaVideoPlayer/player-components/AudioTrackSelection.js', {
    Intl: counting.Intl,
    document: { createElement: () => new FakeElement() },
    deduplicateAudioTracks: tracks => new Map(tracks.map((track, index) => [index, track])),
  }, { shallow: true })
  const self = {
    player: { getAudioTracks: () => Array.from({ length: 50 }, (_, index) => ({ language: 'de', active: index === 0 })) },
    menu,
    currentSelection: {},
    button: new FakeElement(),
    _checkmarkIcon: new FakeElement(),
    onAudioTrackSelected_() {},
    updateVisibility_() {},
  }

  AudioTrackSelection.prototype.updateAudioTracks_.call(self)
  assert.equal(self.audioTrackCount_, 50)
  assert.equal(menu.children[1].children[0].textContent, 'German')
  assert.equal(counting.constructed.length, 1)
})
