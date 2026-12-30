import { EventEmitter } from 'node:events'

import { inert, loadModule } from './load-module.mjs'

/** An object whose methods all resolve */
export const resolving = new Proxy({}, { get: (_, name) => name === 'then' ? undefined : async () => {} })

/**
 * Runs `src/main/index.js`, whose windows and services do nothing unless
 * `stand` provides them.
 * @param {Record<string, any>} [stand] replaces imports, globals, and what `runApp()` declares, as `loadModule` does
 * @param {{ app?: Record<string, any>, platform?: string }} [options] more of Electron's `app`
 * @returns what `runApp()` declares, and `appEvents` to emit events of Electron's `app`
 */
export async function runMainApp(stand, { app, platform = 'linux' } = {}) {
  const appEvents = new EventEmitter()
  const { runApp } = await loadModule('src/main/index.js', {
    app: {
      __proto__: inert,
      commandLine: { __proto__: inert, getSwitchValue: () => '' },
      getPath: () => '/data',
      on: (event, listener) => appEvents.on(event, listener),
      whenReady: () => new Promise(() => {}),
      ...app,
    },
    baseHandlers: { __proto__: resolving, settings: { _findAppReadyRelatedSettings: async () => [] } },
    // With this argument, the file runs the app only when it is called.
    process: { argv: ['--version'], cwd: () => '/', env: {}, on() {}, platform },
    console: { ...console, log() {} },
    getFileArgs: () => [],
    readSetting: async () => undefined,
    // Services that quitting waits for
    pictureInPicture: resolving,
    scheduledBackups: resolving,
    tray: resolving,
    twitchLiveAutoplay: resolving,
    ...stand,
  }, { shallow: true, reuse: true })
  return Object.defineProperties({ appEvents }, Object.getOwnPropertyDescriptors(runApp()))
}
