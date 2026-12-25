import { buildNodeAddon } from '../build/buildCache.mjs'

export const prepareWindowsShare = (arch, output) => buildNodeAddon('windows_share', '_scripts/windows/share', arch, output)

if (import.meta.main && process.platform === 'win32') {
  await prepareWindowsShare(process.arch, process.argv[2])
}
