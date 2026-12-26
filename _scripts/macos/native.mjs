import { buildNodeAddon } from '../build/buildCache.mjs'

export const prepareMacosNative = (arch, output) => buildNodeAddon('macos_native', '_scripts/macos/native', arch, output)

if (import.meta.main && process.platform === 'darwin') {
  await prepareMacosNative(process.arch, process.argv[2])
}
