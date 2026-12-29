import { EventEmitter } from 'node:events'

import { loadModules } from './load-module.mjs'

/**
 * Loads the casting IPC of the main process and the app's preload interface,
 * whose calls reach it from the window and frame of `event`.
 * @param {{ sender: object, senderFrame: object }} event
 * @param {object} casts
 * @param {object} [casts.chromecast]
 * @param {Record<string, any>} casts.settings the saved settings by ID
 * @param {Record<string, any>} stand
 * @returns the preload interface, the bindings of `castIpc.js`, the handlers by
 *   channel, and the page's user activation
 */
export async function loadCastIpc(event, { chromecast = {}, settings }, stand) {
  const handlers = new Map()
  const register = (channel, handler) => handlers.set(channel, handler)
  const userActivation = { isActive: true }
  const ipcRenderer = Object.assign(new EventEmitter(), {
    invoke: async (channel, ...args) => handlers.get(channel)(event, ...args),
    send: (channel, ...args) => handlers.get(channel)(event, ...args),
  })
  event.senderFrame.send = (channel, message) => ipcRenderer.emit(channel, {}, message)
  const [castIpc, { getConfiguredApiServerUrl }, preload] = await loadModules(['src/main/castIpc.js', 'src/main/settings.js', 'src/preload/interface.js'], {
    ipcMain: { handle: register, on: register },
    ipcRenderer,
    navigator: { userActivation },
    readSetting: async id => settings[id],
    getYtDlpExternalStreamHeaders: () => ({}),
    getYtDlpExternalStreamCookieHeader: () => null,
    ...stand,
  }, {
    modules: { 'src/main/ytDlpBinaries.js': {}, 'src/main/ytDlpExternalStreams.js': {}, 'src/main/mainTranslator.js': {}, 'src/datastores/handlers/base.js': {} },
  })
  castIpc.setupCastIpc({ chromecast, fcast: {}, invidiousAuthorizations: new Map(), getConfiguredApiServerUrl })
  return { api: preload.default, castIpc, handlers, userActivation }
}
