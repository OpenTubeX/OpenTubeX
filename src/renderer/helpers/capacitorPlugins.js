import { registerPlugin } from '@capacitor/core'

const plugins = new Map()

/**
 * Registers a native Capacitor plugin once, so modules that load at different
 * times share its proxy instead of registering it twice, which Capacitor rejects.
 * @param {string} name
 */
export function registerPluginOnce(name) {
  if (!plugins.has(name)) plugins.set(name, registerPlugin(name))
  return plugins.get(name)
}
