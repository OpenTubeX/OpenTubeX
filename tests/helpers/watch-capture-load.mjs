import vm from 'node:vm'

import { watchSource as source } from './watch-source.mjs'

const start = source.indexOf('    captureLoad: function (')

/** The watch view's `captureLoad` method, for the views that tests build. */
export const { captureLoad } = vm.runInNewContext(`({ ${source.slice(start, source.indexOf('\n    },', start))}\n} })`)
