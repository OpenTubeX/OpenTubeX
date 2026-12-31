import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { LOCAL_MEDIA_MIME_TYPES } from '../../src/localFiles.js'

/** @param {import('electron-builder').AfterPackContext} context */
export async function prepareWindowsInstallerFileTypes(context) {
  if (context.electronPlatformName !== 'win32') return
  /** @param {(extension: string) => string} getLine */
  const getLines = getLine => Object.keys(LOCAL_MEDIA_MIME_TYPES).map(getLine).join('\n')
  const directory = context.packager.info.buildResourcesDir
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'installer-file-types.nsh'), [
    '!macro WriteSupportedFileTypes',
    getLines(extension => `  WriteRegStr SHELL_CONTEXT "\${APPLICATION_REGISTRY_KEY}\\SupportedTypes" ".${extension}" ""`),
    '!macroend',
    '!macro ForEachFileType macro',
    getLines(extension => `  !insertmacro \${macro} "${extension}"`),
    '!macroend',
    ''
  ].join('\n'))
}
