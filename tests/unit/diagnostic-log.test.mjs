import assert from 'node:assert/strict'
import test from 'node:test'

import {
  captureConsole,
  DIAGNOSTIC_ENTRY_MAX_LENGTH,
  formatDiagnosticMessage,
  redactDiagnosticText,
} from '../../src/diagnosticLog.js'
import { threadCpuMilliseconds } from '../helpers/cpu-time.mjs'

test('URLs keep their origin and path but lose parameters and opaque segments', () => {
  assert.equal(
    redactDiagnosticText('GET https://rr3---sn-4g5e6nzz.googlevideo.com/videoplayback?expire=1&ip=203.0.113.9&sig=abc#t=4 failed.'),
    'GET https://<node>.googlevideo.com/videoplayback?<redacted>#<redacted> failed.'
  )
  assert.equal(
    redactDiagnosticText('https://www.youtube.com/api/manifest/dash/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop/source/youtube'),
    'https://www.youtube.com/api/manifest/dash/<redacted>/source/youtube'
  )
  assert.equal(redactDiagnosticText('http://localhost:9050/'), 'http://localhost:9050/')
  assert.equal(
    redactDiagnosticText('https://i.ytimg.com/vi/aB3dE_fG-h1/hqdefault.jpg https://www.youtube.com/channel/UCa1B2c3D4e5F6g7H8i9J0kL/videos https://www.youtube.com/@examplechannel/videos'),
    'https://i.ytimg.com/vi/<redacted>/hqdefault.jpg https://www.youtube.com/channel/<redacted>/videos https://www.youtube.com/<redacted>/videos'
  )
  assert.equal(
    redactDiagnosticText('https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg https://www.youtube.com/%40examplechannel/videos https://www.youtube.com/%E0%A4/performance'),
    'https://i.ytimg.com/vi/<redacted>/hqdefault.jpg https://www.youtube.com/<redacted>/videos https://www.youtube.com/%E0%A4/performance'
  )
  assert.equal(
    redactDiagnosticText('app://bundle/index.html#/watch/aB3dE_fG-h1?playlistId=PLa1B2c3D4e5F6 app://bundle/index.html#/search/private%20search app://bundle/index.html#/history'),
    'app://bundle/index.html#/watch/<redacted> app://bundle/index.html#/search/<redacted> app://bundle/index.html#/history'
  )
  assert.equal(
    redactDiagnosticText('downloadmedia://file/7/aB3dE_fG-h1?path=%2Fmnt%2Falice%2Fclip.mp4'),
    'downloadmedia://file/7/<redacted>?<redacted>'
  )
  assert.equal(
    redactDiagnosticText('see (https://example.com/a?filters[]=private&q=(secret)) and [https://[2001:db8::5]/watch?account=alice].'),
    'see (https://example.com/a?<redacted>) and [https://[<ip>]/watch?<redacted>].'
  )
})

test('credentials and identifying values are removed from text', () => {
  const text = redactDiagnosticText([
    'Cookie: SID=abc; HSID=def',
    'Authorization: Bearer secret-value',
    '{"poToken":"MnQ3abc","visitorData":"Cgt4"} token=xyz',
    'from 203.0.113.9 and 2001:db8:85a3::8a2e:370:7334 via 127.0.0.1',
    'mail someone@example.com',
    'unsupported proxy type: "socks5://proxyuser:p%40ss@proxy.example:1080"',
    'socks4a://proxyuser:p%40ss@proxy.example:1080 socks5h://proxyuser:p%40ss@proxy.example:1080',
    'request failed: sig=secret-sig and signature: secret-signature',
    'yt-dlp at /home/alice/.local/bin/yt-dlp and C:\\Users\\Bob\\yt-dlp.exe',
  ].join('\n'))

  for (const secret of ['SID=abc', 'secret-sig', 'proxyuser', 'p%40ss', 'secret-signature', 'secret-value', 'MnQ3abc', 'Cgt4', 'xyz', '203.0.113.9', '2001:db8', 'someone@', 'alice', 'Bob']) {
    assert.ok(!text.includes(secret), `${secret} is still in:\n${text}`)
  }
  assert.ok(text.includes('127.0.0.1'))
  assert.ok(text.includes('/home/<user>/.local/bin/yt-dlp'))
})

test('Windows user folders with spaces are redacted completely', () => {
  assert.equal(
    redactDiagnosticText([
      "ENOENT: open 'C:\\Users\\John Smith\\Documents\\backup.db'",
      'at tick (C:\\Users\\Anna Maria Lopez\\AppData\\Local\\Programs\\opentubex\\resources\\app.asar\\dist\\main.js:1:2)',
      '{"path":"C:\\\\Users\\\\John Smith\\\\yt-dlp.exe"}',
      'C:\\Users\\Bob and C:\\Users\\Alice\\yt-dlp.exe at /home/carol and more',
    ].join('\n')),
    [
      "ENOENT: open 'C:\\Users\\<user>\\Documents\\backup.db'",
      'at tick (C:\\Users\\<user>\\AppData\\Local\\Programs\\opentubex\\resources\\app.asar\\dist\\main.js:1:2)',
      '{"path":"C:\\\\Users\\\\<user>\\\\yt-dlp.exe"}',
      'C:\\Users\\<user> and C:\\Users\\<user>\\yt-dlp.exe at /home/<user> and more',
    ].join('\n')
  )
})

test('IPv6 addresses that start with compressed zero groups are redacted', () => {
  assert.equal(
    redactDiagnosticText('from ::2, ::abcd:1234 and ::ffff:c000:280 via ::1 in Foo::abc'),
    'from <ip>, <ip> and <ip> via ::1 in Foo::abc'
  )
  assert.equal(redactDiagnosticText('https://[::ffff:c000:280]/a?b=c'), 'https://[<ip>]/a?<redacted>')
})

test('console arguments are serialized with errors, nested data and sensitive keys', () => {
  const error = new Error('Request failed')
  error.code = 1001
  error.data = ['https://example.com/a?key=1', 403, { headers: { 'set-cookie': 'a=b', 'content-type': 'video/mp4' } }, new Uint8Array(512)]
  const message = formatDiagnosticMessage(['Player error', error])

  assert.match(message, /^Player error Error: Request failed\n\s+at /)
  assert.ok(message.includes('code: 1001'))
  assert.ok(message.includes('"https://example.com/a?<redacted>", 403'))
  assert.ok(message.includes('set-cookie: <redacted>, content-type: "video/mp4"'))
  assert.ok(message.includes('Uint8Array(512)'))
})

test('credentials inside nested JSON strings are redacted', () => {
  const nested = formatDiagnosticMessage(['failed', { body: '{"token":"abc def","id":7}' }])
  assert.ok(!/abc|def/.test(nested), nested)
  assert.ok(nested.includes('\\"id\\":7'), nested)

  const doublyNested = formatDiagnosticMessage(['failed', { body: JSON.stringify({ data: JSON.stringify({ poToken: 'ghi jkl' }) }) }])
  assert.ok(!/ghi|jkl/.test(doublyNested), doublyNested)
})

test('values logged after a credential label are redacted', () => {
  assert.equal(formatDiagnosticMessage(['Cookie', 'SID=abc; HSID=def']), 'Cookie <redacted>')
  assert.equal(formatDiagnosticMessage(['poToken:', 'MnQ3abc', 'kept']), 'poToken: <redacted> kept')
  assert.equal(formatDiagnosticMessage(['Using token %s for %s', 'abc123', 'web']), 'Using token <redacted> for web')
  // Ordinary messages that mention a credential keep their details
  assert.equal(formatDiagnosticMessage(['Failed to refresh after a token change', 'reason']), 'Failed to refresh after a token change reason')
})

test('format substitutions, circular values and long messages are handled', () => {
  const value = { name: 'loop' }
  value.self = value
  assert.equal(formatDiagnosticMessage(['Missing key "%s" (%d)', 'play', '4.7', value]), 'Missing key "play" (4) {name: "loop", self: [Circular]}')
  assert.ok(formatDiagnosticMessage(['x'.repeat(DIAGNOSTIC_ENTRY_MAX_LENGTH + 10)]).endsWith('… (10 more characters)'))
})

test('collections are only read as far as the serialized items', () => {
  let reads = 0
  const object = {}
  for (let index = 0; index < 1000; index++) {
    Object.defineProperty(object, `key${index}`, { enumerable: true, get: () => { reads++; return index } })
  }
  assert.match(formatDiagnosticMessage([object]), /^\{key0: 0, .*key24: 24, … more\}$/)
  assert.equal(reads, 25)

  reads = 0
  const error = new Error('Payload failed')
  for (let index = 0; index < 1000; index++) {
    Object.defineProperty(error, `key${index}`, { enumerable: true, get: () => { reads++; return index } })
  }
  assert.match(formatDiagnosticMessage(['x', error]), /key24: 24, … more\}$/)
  assert.equal(reads, 25)

  let iterated = 0
  class CountingSet extends Set {
    * [Symbol.iterator] () {
      for (const item of super.values()) {
        iterated++
        yield item
      }
    }
  }
  const set = new CountingSet(Array.from({ length: 1000 }, (_, index) => index))
  assert.match(formatDiagnosticMessage([set]), /^Set\(1000\) \[0, .*24, … 975 more\]$/)
  assert.ok(iterated <= 26, `iterated ${iterated} items`)
  assert.match(formatDiagnosticMessage([new Map([['a', 1], ['b', 2]])]), /^Map\(2\) \{a: 1, b: 2\}$/)
})

test('console capture forwards calls once, ignores logging from the recorder and can be undone', () => {
  const output = []
  const target = Object.fromEntries(['debug', 'log', 'info', 'warn', 'error'].map(level => [level, (...args) => output.push([level, ...args])]))
  const recorded = []
  const originalWarn = target.warn
  const restore = captureConsole(target, (level, args) => {
    recorded.push([level, ...args])
    target.error('nested')
    throw new Error('recorder failure')
  })

  target.warn('first', 1)
  assert.deepEqual(output, [['warn', 'first', 1], ['error', 'nested']])
  assert.deepEqual(recorded, [['warn', 'first', 1]])

  restore()
  assert.equal(target.warn, originalWarn)
  target.warn('after')
  assert.equal(recorded.length, 1)
})

test('huge messages are bounded before redaction and keep secrets near the cut redacted', () => {
  const beforeSecret = 'a-'.repeat((DIAGNOSTIC_ENTRY_MAX_LENGTH - 200) / 2)
  const text = `${beforeSecret} token=secret-value ${'b-'.repeat(1500000)}`
  const start = threadCpuMilliseconds()
  const message = formatDiagnosticMessage(['Response body', text])
  const elapsed = threadCpuMilliseconds() - start

  assert.ok(elapsed < 1000, `formatting took ${Math.round(elapsed)} ms of CPU time`)
  assert.ok(message.includes(' token=<redacted> '))
  assert.ok(!message.includes('secret-value'))
  assert.ok(message.length < DIAGNOSTIC_ENTRY_MAX_LENGTH + 50, `${message.length} characters`)
  assert.match(message, /… \(\d+ more characters\)$/)

  const closersStart = threadCpuMilliseconds()
  assert.equal(redactDiagnosticText(`https://example.com/a?b=c${')'.repeat(8000)}`), `https://example.com/a?<redacted>${')'.repeat(8000)}`)
  const closersElapsed = threadCpuMilliseconds() - closersStart
  assert.ok(closersElapsed < 100, `trimming closing brackets is linear, but took ${Math.round(closersElapsed)} ms of CPU time`)
})
