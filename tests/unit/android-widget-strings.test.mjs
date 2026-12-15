import assert from 'node:assert/strict'
import test from 'node:test'

import { androidFormatString, escapeAndroidString } from '../../_scripts/android/prepare.mjs'

test('escapes Android string resource values', () => {
  assert.equal(escapeAndroidString('Video\'s "A" & <B> \\n'), 'Video\\\'s \\"A\\" &amp; &lt;B&gt; \\\\n')
  assert.equal(escapeAndroidString('@string/x'), '\\@string/x')
  assert.equal(escapeAndroidString('?attr'), '\\?attr')
  assert.equal(escapeAndroidString('a@b?'), 'a@b?')
})

// getString throws on a malformed format, which would crash the app at launch.
test('turns placeholders into getString arguments', () => {
  assert.equal(androidFormatString('{minimum}% of {version}', ['version', 'minimum']), '%2$s%% of %1$s')
  assert.equal(androidFormatString('100%', []), '100%')
  assert.throws(() => androidFormatString('Version', ['version']), /Missing \{version\}/)
})
