import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { LOCAL_MEDIA_MIME_TYPES } from '../../src/localFiles.js'

/** @param {import('electron-builder').AfterPackContext} context */
export async function prepareWindowsInstallerFileTypes(context) {
  if (context.electronPlatformName !== 'win32') return
  const lines = Object.keys(LOCAL_MEDIA_MIME_TYPES)
    .map(extension => `  WriteRegStr SHELL_CONTEXT "\${APPLICATION_REGISTRY_KEY}\\SupportedTypes" ".${extension}" ""`)
  const directory = context.packager.info.buildResourcesDir
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'installer-file-types.nsh'), `!macro WriteSupportedFileTypes\n${lines.join('\n')}\n!macroend\n`)
}
