import path from 'node:path'

import { LOCAL_MEDIA_MIME_TYPES } from '../../src/localFiles.js'
import packageDetails from '../../package.json' with { type: 'json' }
import { linuxPackageScripts } from '../linux/packageScripts.mjs'
import { patchLinuxMprisName } from '../linux/patchMprisName.mjs'
import { prepareWindowsInstallerFileTypes } from '../windows/installerFileTypes.mjs'
import { prepareWindowsInstallerTranslations } from '../windows/installerTranslations.mjs'

// Release builds write the deb and rpm changelogs here with storeReleaseNotes.mjs.
const packageChangelogs = process.env.PACKAGE_CHANGELOG_DIR

/** @satisfies {import('electron-builder').Configuration} */
export default {
  appId: `io.opentubex.${packageDetails.name}`,
  copyright: 'Copyleft © 2020-2026',
  asarUnpack: ['dist/windows_share.node', 'dist/macos_native.node', 'dist/opentubex-cast', 'dist/opentubex-cast.exe', 'dist/ytDlpPlugins/**'],
  // compression: 'store',
  productName: packageDetails.productName,
  directories: {
    output: './build/',
  },
  protocols: [
    {
      name: 'OpenTubeX',
      schemes: [
        'opentubex'
      ]
    }
  ],
  files: [
    '_icons/iconColor.*',
    'icon.svg',
    'dist/**/*',
    '!dist/web/*',
    '!node_modules/**/*',
  ],

  // As we bundle all dependencies with Rspack, the `node_modules` folder is excluded from packaging in the `files` array.
  // electron-builder will however still spend time scanning the `node_modules` folder and building up a list of dependencies,
  // returning `false` from the `beforeBuild` hook skips that.
  beforeBuild: () => Promise.resolve(false),
  afterPack: async context => {
    await patchLinuxMprisName(context)
    await prepareWindowsInstallerTranslations(context)
    await prepareWindowsInstallerFileTypes(context)
  },
  dmg: {
    contents: [
      {
        path: '/Applications',
        type: 'link',
        x: 410,
        y: 230,
      },
      {
        type: 'file',
        x: 130,
        y: 230,
      },
    ],
    window: {
      height: 380,
      width: 540,
    }
  },
  linux: {
    category: 'AudioVideo;Video;Player;Feed;Network',
    synopsis: packageDetails.description,
    // The desktop files in the aur and flatpak repositories list them too
    mimeTypes: [...new Set([
      ...Object.values(LOCAL_MEDIA_MIME_TYPES),
      // What shared-mime-info calls some of these files, newer versions differently
      'audio/matroska', 'audio/vnd.wave', 'audio/x-m4b', 'audio/x-opus+ogg', 'audio/x-vorbis+ogg', 'audio/x-wav',
      'video/matroska', 'video/x-theora+ogg',
    ])],
    icon: '_icons/icon.svg',
    target: ['deb', 'zip', '7z', 'rpm', 'pacman'], // 'flatpak'],
  },
  // See the following issues for more information
  // https://github.com/jordansissel/fpm/issues/1503
  // https://github.com/jgraph/drawio-desktop/issues/259
  rpm: {
    // build.mjs writes these with prepareLinuxPackageScripts
    afterInstall: linuxPackageScripts.rpmAfterInstall,
    depends: [
      'gtk3',
      'libnotify',
      'nss',
      '(libXtst or libXtst6)',
      'xdg-utils',
      'at-spi2-core',
      '(libuuid or libuuid1)'
    ],
    fpm: [
      '--rpm-rpmbuild-define=_build_id_links none',
      // rpm 6 writes v6 packages by default, which EL9 and EL10 cannot unpack
      '--rpm-rpmbuild-define=_rpmformat 4',
      ...(packageChangelogs ? ['--rpm-changelog', path.join(packageChangelogs, 'rpm')] : []),
    ]
  },
  deb: {
    packageCategory: 'video',
    // build.mjs writes these with prepareLinuxPackageScripts
    afterInstall: linuxPackageScripts.debAfterInstall,
    afterRemove: linuxPackageScripts.debAfterRemove,
    depends: [
      'libgtk-3-0',
      'libnotify4',
      'libnss3',
      'libxss1',
      'libxtst6',
      'xdg-utils',
      'libatspi2.0-0',
      'libuuid1',
      'libsecret-1-0',
      // Electron links these directly, and minimal installs and containers lack them
      'libgbm1',
      'libasound2'
    ],
    ...(packageChangelogs && { fpm: ['--deb-changelog', path.join(packageChangelogs, 'debian')] }),
  },

  // NOTE: this exists purely for local development builds, we will not provide support for flatpaks built this way!
  // This is here if unofficial builds need to be made
  // The arguments and versions below are examples only and may become outdated
  // The source of truth for the current Flatpak configuration is the Flathub repository
  /*
  flatpak: {
    // install flatpak builder
    // install electron app from flathub. Ex: flatpak install flathub org.electronjs.Electron2.BaseApp/x86_64/25.08
    finishArgs: [
      '--device=dri',
      '--share=ipc',
      '--socket=wayland',
      '--socket=fallback-x11',
      '--socket=pulseaudio',
      '--share=network',
      '--own-name=org.mpris.MediaPlayer2.chromium.*',
      '--own-name=org.mpris.MediaPlayer2.opentubex',
      '--talk-name=org.freedesktop.PowerManagement',
      '--talk-name=org.freedesktop.ScreenSaver',
      '--talk-name=org.gnome.SessionManager',
      '--talk-name=org.gnome.SettingsDaemon'
    ],
    runtimeVersion: '25.08',
    baseVersion: '25.08',
  },
  */
  mac: {
    category: 'public.app-category.utilities',
    icon: '_icons/iconMac.icns',
    target: ['dmg', 'zip', '7z'],
    type: 'distribution',
    extendInfo: {
      NSLocalNetworkUsageDescription: 'OpenTubeX discovers and controls Cast devices on your local network.',
      NSBonjourServices: ['_googlecast._tcp', '_fcast._tcp'],
      CFBundleURLTypes: [
        'opentubex'
      ],
      CFBundleURLSchemes: [
        'opentubex'
      ],
      // Offers the app in "Open With" without making it the default. `fileAssociations`
      // would also take over the file types on Windows.
      CFBundleDocumentTypes: [
        {
          CFBundleTypeName: 'Media file',
          CFBundleTypeRole: 'Viewer',
          LSHandlerRank: 'Alternate',
          CFBundleTypeExtensions: Object.keys(LOCAL_MEDIA_MIME_TYPES),
        }
      ],

      // Clear the default usage descriptions in the Info.plist file set by Electron that we don't need
      // see: https://github.com/electron/electron/blob/main/shell/browser/resources/mac/Info.plist
      NSAudioCaptureUsageDescription: undefined,
      NSBluetoothAlwaysUsageDescription: undefined,
      NSBluetoothPeripheralUsageDescription: undefined,
      NSCameraUsageDescription: undefined,
      NSMicrophoneUsageDescription: undefined,
    },

    // Enable ad-hoc signing
    // If we skip signing entirely, macOS says that the application is damaged, which makes users open bug reports.
    // With an ad-hoc signature it still refuses to launch by default but with the reason that it cannot verify the signature
    identity: '-'
  },
  win: {
    icon: '_icons/icon.ico',
    target: ['nsis', 'zip', '7z', 'portable'],
  },
  nsis: {
    allowToChangeInstallationDirectory: true,
    oneClick: false,
    createDesktopShortcut: false,
    include: '_scripts/windows/installer.nsh',
  },
}
