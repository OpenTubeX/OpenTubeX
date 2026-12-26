import path from 'node:path'
import { windowsPortableFiles } from './interposer.mjs'

export function withWindowsPortable (config, architecture = 'x64') {
  return {
    ...config,
    // electron-builder changes this array, which would break the next build that uses it.
    files: [...(config.files ?? [])],
    extraFiles: [
      ...(config.extraFiles ?? []),
      ...(architecture === 'x64' ? windowsPortableFiles : []),
      { from: path.join(import.meta.dirname, 'portable.marker'), to: 'portable.marker' }
    ]
  }
}
