import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the shipped Shaka bundle contains both patched uses of the hide delay', () => {
  const bundle = readFileSync(new URL('../../node_modules/shaka-player/dist/shaka-player.ui-es2021.js', import.meta.url), 'utf8')
  // After user input and after seeking. Compare a configured delay with the default 3 s by hand when upgrading Shaka.
  assert.equal(bundle.match(/playingInterfaceHideDelay/g)?.length, 2)
})
