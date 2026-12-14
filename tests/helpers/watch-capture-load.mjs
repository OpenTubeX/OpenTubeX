import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../../src/renderer/views/Watch/Watch.js', import.meta.url), 'utf8')
const start = source.indexOf('    captureLoad: function (')

/** The watch view's `captureLoad` method, for the views that tests build. */
export const { captureLoad } = vm.runInNewContext(`({ ${source.slice(start, source.indexOf('\n    },', start))}\n} })`)
