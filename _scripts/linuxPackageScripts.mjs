import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const projectDirectory = path.join(import.meta.dirname, '..')
const scriptDirectory = path.join(import.meta.dirname, 'linux')
const outputDirectory = path.join('build', 'package-scripts')

/** Package scripts that `prepareLinuxPackageScripts` writes, relative to the project directory. */
export const linuxPackageScripts = {
  debAfterInstall: path.join(outputDirectory, 'deb-after-install.tpl'),
  debAfterRemove: path.join(outputDirectory, 'deb-after-remove.tpl'),
  rpmAfterInstall: path.join(outputDirectory, 'rpm-after-install.tpl'),
}

const defaultTemplate = (name) => {
  const electronBuilder = path.dirname(require.resolve('electron-builder/package.json'))
  const appBuilderLib = path.dirname(require.resolve('app-builder-lib/package.json', { paths: [electronBuilder] }))
  return readFile(path.join(appBuilderLib, 'templates', 'linux', name), 'utf8')
}

const fill = (script, values) => script.replace(/@([A-Z_]+)@/g, (match, name) => {
  if (!(name in values)) {
    throw new Error(`No value for ${match} in a Linux package script`)
  }
  return values[name]
})

/**
 * Write the deb and rpm scripts: electron-builder's defaults, followed by the
 * OpenTubeX additions that set up the APT or RPM repository of the build's
 * channel, so packages installed from a downloaded file receive updates.
 *
 * @param {string} version the version in package.json; nightly builds contain `-nightly-`
 * @param {string} [directory] the project directory to write `linuxPackageScripts` into
 */
export async function prepareLinuxPackageScripts (version, directory = projectDirectory) {
  const nightly = version.includes('-nightly-')
  const archiveKeyring = (await readFile(path.join(scriptDirectory, 'opentubex-archive-keyring.asc'), 'utf8')).trim()
  const values = {
    ARCHIVE_KEYRING: archiveKeyring,
    SUITE: nightly ? 'nightly' : 'stable',
    REPOSITORY_ID: nightly ? 'opentubex-nightly' : 'opentubex',
    REPOSITORY_NAME: nightly ? 'OpenTubeX Nightly' : 'OpenTubeX',
    REPOSITORY_URL: nightly ? 'https://rpm.opentubex.org/nightly/' : 'https://rpm.opentubex.org/',
    METADATA_EXPIRE: nightly ? '1h' : '6h',
  }

  const scripts = [
    [linuxPackageScripts.debAfterInstall, 'after-install.tpl', 'deb-after-install.sh'],
    [linuxPackageScripts.debAfterRemove, 'after-remove.tpl', 'deb-after-remove.sh'],
    [linuxPackageScripts.rpmAfterInstall, 'after-install.tpl', 'rpm-after-install.sh'],
  ]

  await mkdir(path.join(directory, outputDirectory), { recursive: true })
  for (const [output, template, addition] of scripts) {
    const script = fill(await readFile(path.join(scriptDirectory, addition), 'utf8'), values)
    // electron-builder fills ${name} macros in these templates and fails on unknown ones.
    if (/\$\{[a-zA-Z]+\}/.test(script)) {
      throw new Error(`${addition} must not use \${name} expansions, electron-builder reads them as macros`)
    }
    await writeFile(path.join(directory, output), `${(await defaultTemplate(template)).trimEnd()}\n\n${script}`)
  }
}
