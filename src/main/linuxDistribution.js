import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'

/**
 * The distribution's name and version from its os-release file.
 * @returns {Promise<{ platform: string, release: string } | null>}
 */
export async function getLinuxDistributionInfo() {
  // In a Flatpak, the other files name its runtime.
  const paths = [...(process.env.FLATPAK_ID === undefined ? [] : ['/run/host/os-release']), '/etc/os-release', '/usr/lib/os-release']
  for (const path of paths) {
    try {
      const values = parseEnv(await readFile(path, 'utf8'))
      const platform = values.PRETTY_NAME || values.NAME
      // Rolling distributions have only a build ID.
      const release = values.VERSION_ID || values.BUILD_ID || ''
      if (platform) return { platform, release: platform.includes(release) ? '' : release }
    } catch {}
  }
  return null
}
