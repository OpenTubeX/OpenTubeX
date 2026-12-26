import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homeWidgetStrings, loadTranslator, locales, root, shareExtensionStrings } from '../i18n/nativeTranslations.mjs'

// iOS localizes InfoPlist.strings and the widget extension independently of the renderer's locale loader.
const read = path => readFileSync(new URL(path, root), 'utf8')
const projectPath = new URL('ios/App/App.xcodeproj/project.pbxproj', root)
let project = readFileSync(projectPath, 'utf8')

const translateEnglish = loadTranslator('en-US')
const stringsFile = entries => `${entries.map(([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)};`).join('\n')}\n`
// The share extension's format strings use %@ where the messages have a named placeholder.
const format = message => message.replaceAll(/\{[^{}]+\}/g, '%@')

for (const { name, directory, file, idPrefix, groupId, indent = '', groupComment = '', strings } of [
  {
    name: 'permission',
    directory: 'App',
    file: 'InfoPlist.strings',
    idPrefix: 'A12791',
    groupId: 'A12790000000000000000031',
    indent: '\t\t',
    strings: translate => [
      ['NSCameraUsageDescription', translate('Settings', 'Sync Settings', 'Pairing Scan Hint')],
      ['NSLocalNetworkUsageDescription', translate('Native Permissions', 'Local Network')]
    ]
  },
  // The extensions' SwiftUI strings use the en-US messages as their keys.
  {
    name: 'widget',
    directory: 'OpenTubeXWidgets',
    file: 'Localizable.strings',
    idPrefix: 'E1D6E8',
    groupId: 'E1D6E7000000000000000008',
    groupComment: ' /* Localizable.strings */',
    strings: translate => Object.values(homeWidgetStrings)
      .map(key => [translateEnglish('Home Widgets', key), translate('Home Widgets', key)])
  },
  {
    name: 'share extension',
    directory: 'OpenTubeXShare',
    file: 'Localizable.strings',
    idPrefix: '5A4E5F',
    groupId: '5A4E5E000000000000000008',
    groupComment: ' /* Localizable.strings */',
    strings: translate => shareExtensionStrings
      .map(key => [format(translateEnglish('Share Menu', key)), format(translate('Share Menu', key))])
  }
]) {
  const ids = []
  const references = locales.map((locale, index) => {
    const localeDirectory = new URL(`ios/App/${directory}/${locale}.lproj/`, root)
    mkdirSync(localeDirectory, { recursive: true })
    writeFileSync(new URL(file, localeDirectory), stringsFile(strings(loadTranslator(locale))))
    const id = `${idPrefix}${index.toString(16).padStart(18, '0')}`.toUpperCase()
    ids.push(id)
    return `${indent}${id} = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = "${locale}"; path = "${locale}.lproj/${file}"; sourceTree = "<group>"; };`
  })
  const start = `/* Begin iOS ${name} localizations */`
  const end = `/* End iOS ${name} localizations */`
  if (!project.includes(start)) throw new Error(`Unable to localize the iOS ${name}: missing project markers`)
  project = project.slice(0, project.indexOf(start)) +
    `${start}\n${references.join('\n')}\n${groupId}${groupComment} = {isa = PBXVariantGroup; children = (${ids.join(',')},); name = ${file}; sourceTree = "<group>"; };\n` +
    project.slice(project.indexOf(end))
}
const { version } = JSON.parse(read('package.json'))
const isNightly = /-nightly-\d+$/.test(version)
const appId = isNightly ? 'org.opentubex.app.nightly' : 'org.opentubex.app'
const appName = isNightly ? 'OpenTubeX Nightly' : 'OpenTubeX'
const appUrlScheme = isNightly ? 'opentubex-nightly' : 'opentubex'
// Only the Release configurations change; Debug keeps its Dev identity.
// The extensions' identifiers and App Group derive from the app's.
for (const [target, configuration, settings] of [
  ['app', '504EC3181FED79650016851F', { PRODUCT_BUNDLE_IDENTIFIER: appId, APP_DISPLAY_NAME: `"${appName}"`, APP_URL_SCHEME: appUrlScheme }],
  ['widget', 'E1D6E7000000000000000043', { APP_BUNDLE_IDENTIFIER: appId, APP_URL_SCHEME: appUrlScheme }],
  ['share extension', '5A4E5E000000000000000043', { APP_BUNDLE_IDENTIFIER: appId, APP_URL_SCHEME: appUrlScheme }]
]) {
  let missing = ['Release configuration']
  project = project.replace(new RegExp(`${configuration} /\\* Release \\*/ = \\{[\\s\\S]*?buildSettings = \\{[\\s\\S]*?\\n\\t\\t\\t\\};`), block => {
    missing = Object.keys(settings).filter(name => !block.includes(`${name} = `))
    return Object.entries(settings).reduce((text, [name, value]) => text.replace(new RegExp(`${name} = [^;]+;`), `${name} = ${value};`), block)
  })
  if (missing.length > 0) throw new Error(`Unable to configure iOS Release identity: missing ${missing.join(', ')} of the ${target}`)
}
const configPath = new URL('ios/App/App/capacitor.config.json', root)
const config = JSON.parse(readFileSync(configPath, 'utf8'))
config.appId = appId
config.appName = appName
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`)
project = project.replaceAll(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version.split('-')[0]};`)
// ManagedMediaSource and AbortSignal.any are required by playback and networking.
project = project.replaceAll(/IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g, 'IPHONEOS_DEPLOYMENT_TARGET = 17.4;')
writeFileSync(projectPath, project)

// Capacitor regenerates this package during sync. Reapply the native dependency.
const packagePath = new URL('ios/App/CapApp-SPM/Package.swift', root)
let capacitorPackage = readFileSync(packagePath, 'utf8')
capacitorPackage = capacitorPackage.replace('platforms: [.iOS(.v17)]', 'platforms: [.iOS("17.4")]')
const ffmpegPackage = '.package(name: "OpenTubeXFFmpeg", path: "../FFmpegKit")'
const ffmpegProduct = '.product(name: "OpenTubeXFFmpeg", package: "OpenTubeXFFmpeg")'
if (!capacitorPackage.includes(ffmpegPackage)) {
  capacitorPackage = capacitorPackage.replace('\n    dependencies: [', `\n    dependencies: [\n        ${ffmpegPackage},`)
}
if (!capacitorPackage.includes(ffmpegProduct)) {
  capacitorPackage = capacitorPackage.replace('\n            dependencies: [\n                .product', `\n            dependencies: [\n                ${ffmpegProduct},\n                .product`)
}
if (!capacitorPackage.includes(ffmpegPackage) || !capacitorPackage.includes(ffmpegProduct)) {
  throw new Error('Unable to configure the Capacitor Swift package for FFmpegKit')
}
writeFileSync(packagePath, capacitorPackage)
