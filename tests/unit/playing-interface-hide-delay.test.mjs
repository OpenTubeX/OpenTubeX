import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const bundle = readFileSync(new URL('../../node_modules/shaka-player/dist/shaka-player.ui-es2021.js', import.meta.url), 'utf8')

test('shipped bundle uses the delay for input and seeking', () => {
  // Controls#onUserInput_ and Controls#setSeeking, whose names change with every Shaka release
  const [onUserInput] = bundle.match(/function [\w$]+\(a,b=!1,c=!1\)\{[^}]*playingInterfaceHideDelay[^}]*\}/)
  const [setSeeking] = bundle.match(/[\w$]+\(a\)\{\(this\.[\w$]+=\s*a\)[^}]*playingInterfaceHideDelay[^}]*\}/)
  const [, tickAfter] = setSeeking.match(/\.([\w$]+)\(Number\(/)

  const scheduled = []
  // Stands in for every element, timer, and method of the controls
  const part = Object.assign(() => true, {
    classList: { remove() {} },
    dataset: {},
    stop() {},
    [tickAfter]: seconds => scheduled.push(seconds),
  })
  const controls = new Proxy({}, { get: () => part, set: () => true })
  const helpers = Object.fromEntries([...onUserInput.matchAll(/([\w$]+)\(a\)/g)].map(([, name]) => [name, () => {}]))
  const input = vm.runInNewContext(`(${onUserInput})`, { ...helpers, Number })
  const seek = Object.values(vm.runInNewContext(`({${setSeeking}})`, { Number }))[0]

  for (const delay of [undefined, '7.5']) {
    if (delay === undefined) delete part.dataset.playingInterfaceHideDelay
    else part.dataset.playingInterfaceHideDelay = delay
    for (const mouseMoved of [true, false]) {
      input(controls, mouseMoved)
      assert.deepEqual(scheduled.splice(0), [delay === undefined ? 3 : Number(delay)])
    }
    // The controls stay until a moving finger is lifted
    input(controls, false, true)
    seek.call(controls, true)
    assert.deepEqual(scheduled, [])
    seek.call(controls, false)
    assert.deepEqual(scheduled.splice(0), [delay === undefined ? 3 : Number(delay)])
  }
})
