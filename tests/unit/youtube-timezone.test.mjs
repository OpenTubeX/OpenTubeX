import assert from 'node:assert/strict'
import test from 'node:test'

import { loadLocalApi } from '../helpers/local-api.mjs'
import { inert } from '../helpers/load-module.mjs'
import { resolving, runMainApp } from '../helpers/main-app.mjs'

const hooks = {}
const app = await runMainApp({
  session: {
    defaultSession: {
      __proto__: inert,
      getUserAgent: () => 'Chrome',
      webRequest: { __proto__: inert, ...Object.fromEntries(['onBeforeSendHeaders', 'onHeadersReceived'].map(name => [name, (_filter, hook) => { hooks[name] = hook }])) },
    },
  },
  rendererCors: { rememberRequest() {}, allowResponse: () => ({}) },
  createWindow: async () => {},
  liveReminderManager: resolving,
  loadAllTabSessions: async () => [],
  setInterval() {},
  applyYtDlpPlaybackCacheSettings: async () => {},
  restoreYtDlpDownloadQueue: async () => {},
  translateTrayAndDock: async () => {},
}, { app: { userAgentFallback: '' } })
app.appEvents.emit('ready')
while (!hooks.onHeadersReceived) await new Promise(resolve => setImmediate(resolve))

const requestHook = name => (details) => {
  let result
  hooks[name](details, value => { result = value })
  return result
}

for (const url of ['https://www.youtube.com/watch?v=example', 'https://www.youtube.com/?hl=en']) {
  test(`applies the renderer timezone cookie without leaking X-Cookie: ${url}`, () => {
    const hook = requestHook('onBeforeSendHeaders')
    for (const cookie of [undefined, 'SOCS=value']) {
      const headers = { 'X-Cookie': 'PREF=tz=Europe.Warsaw', Origin: 'app://bundle' }
      if (cookie) headers.Cookie = cookie
      const { requestHeaders } = hook({ url, requestHeaders: headers })
      assert.equal(requestHeaders.Cookie, cookie ? `${cookie};PREF=tz=Europe.Warsaw` : 'PREF=tz=Europe.Warsaw')
      assert.equal(requestHeaders['X-Cookie'], undefined)
      assert.equal(requestHeaders['Sec-Fetch-Mode'], 'navigate')
    }
  })

  test(`removes tracking cookies from the HTML response: ${url}`, () => {
    const responseHeaders = { 'set-cookie': ['tracking=value'], 'content-type': ['text/html'] }
    requestHook('onHeadersReceived')({ url, responseHeaders })
    assert.equal(responseHeaders['set-cookie'], undefined)
    assert.deepEqual(responseHeaders['content-type'], ['text/html'])
  })
}

for (const timeZone of ['Europe/Warsaw', undefined]) {
  test(`HTML fetching handles the renderer timezone ${timeZone}`, async () => {
    const { getHTMLPage } = await loadLocalApi({
      process: { env: { IS_ELECTRON: true } },
      Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone }) }) }
    })
    const stop = new Error('stop after capturing headers')
    let headers
    await assert.rejects(getHTMLPage('https://www.youtube.com/', 'homepage', (_url, init) => {
      headers = init.headers
      throw stop
    }), error => error === stop)
    assert.equal(headers['X-Cookie'], timeZone ? 'PREF=tz=Europe.Warsaw' : undefined)
  })
}
