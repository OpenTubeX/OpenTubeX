// The JS service that webOS runs next to the app.
import path from 'node:path'
// Part of webOS
import Service from 'webos-service'

import { createAppServer } from './server.js'

// The browser keeps the library per address, which includes the port, so
// another number would hide the library on every TV.
const PORT = 18918
// Time for the page to load and subscribe, and to subscribe again after a reload
const UNUSED_TIMEOUT_MS = 60000

const service = new Service('org.opentubex.app.service')
const pages = new Set()
/** @type {Promise<object> | null} */
let activity = null
let unusedTimer

// webOS stops a service after five idle seconds unless an activity is running.
function stayAwake() {
  clearTimeout(unusedTimer)
  activity ??= new Promise(resolve => service.activityManager.create('serve', resolve))
}

function sleepWhenUnused() {
  clearTimeout(unusedTimer)
  unusedTimer = setTimeout(async () => {
    const unused = activity
    activity = null
    service.activityManager.complete(await unused)
  }, UNUSED_TIMEOUT_MS)
}

let listening = null
function listen() {
  listening ??= new Promise((resolve, reject) => {
    createAppServer(path.join(__dirname, 'web')).once('error', reject).listen(PORT, '127.0.0.1', resolve)
  }).catch(error => {
    listening = null
    throw error
  })
  return listening
}

service.register('start', async message => {
  stayAwake()
  if (pages.size === 0) sleepWhenUnused()
  try {
    await listen()
    message.respond({ returnValue: true, url: `http://127.0.0.1:${PORT}/frame.html` })
  } catch (error) {
    message.respond({ returnValue: false, errorText: error.message })
  }
})

service.register('keepAlive', message => {
  if (message.isSubscription) {
    pages.add(message.uniqueToken)
    stayAwake()
  }
  message.respond({ returnValue: true, subscribed: message.isSubscription })
}, message => {
  pages.delete(message.uniqueToken)
  if (pages.size === 0) sleepWhenUnused()
})
