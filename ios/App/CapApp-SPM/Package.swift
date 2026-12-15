// swift-tools-version: 5.9
import PackageDescription

// DO NOT MODIFY THIS FILE - managed by Capacitor CLI commands
let package = Package(
    name: "CapApp-SPM",
    platforms: [.iOS("17.4")],
    products: [
        .library(
            name: "CapApp-SPM",
            targets: ["CapApp-SPM"])
    ],
    dependencies: [
        .package(name: "OpenTubeXFFmpeg", path: "../FFmpegKit"),
        .package(name: "capacitor-ios", path: "symlinks/capacitor-ios"),
        .package(name: "CapacitorCommunityKeepAwake", path: "../../../node_modules/.pnpm/@capacitor-community+keep-awake@8.0.1_@capacitor+core@9.2.0/node_modules/@capacitor-community/keep-awake"),
        .package(name: "CapacitorCommunityScreenBrightness", path: "../../../node_modules/.pnpm/@capacitor-community+screen-brightness@8.0.0_patch_hash=92c0cd00ac50c22d0829cec4df0b631_042a78c6beba6cbc19480874d1c34510/node_modules/@capacitor-community/screen-brightness"),
        .package(name: "CapacitorApp", path: "../../../node_modules/.pnpm/@capacitor+app@9.0.2_@capacitor+core@9.2.0/node_modules/@capacitor/app"),
        .package(name: "CapacitorBrowser", path: "../../../node_modules/.pnpm/@capacitor+browser@9.0.2_@capacitor+core@9.2.0/node_modules/@capacitor/browser"),
        .package(name: "CapacitorDevice", path: "../../../node_modules/.pnpm/@capacitor+device@9.0.2_@capacitor+core@9.2.0/node_modules/@capacitor/device"),
        .package(name: "CapacitorFilesystem", path: "../../../node_modules/.pnpm/@capacitor+filesystem@9.0.0_@capacitor+core@9.2.0/node_modules/@capacitor/filesystem"),
        .package(name: "CapacitorHaptics", path: "../../../node_modules/.pnpm/@capacitor+haptics@9.0.0_@capacitor+core@9.2.0/node_modules/@capacitor/haptics"),
        .package(name: "CapacitorLocalNotifications", path: "../../../node_modules/.pnpm/@capacitor+local-notifications@9.0.0_patch_hash=59d1a3665fb92225eb3e377f2653c476dd7220a_55f41a6b904c7c1649b7448bd9d442df/node_modules/@capacitor/local-notifications"),
        .package(name: "CapacitorShare", path: "../../../node_modules/.pnpm/@capacitor+share@9.0.2_patch_hash=bb44c871183db415b4678d46312f606c86407440f60f6d46e8c132c21a1bad4d_@capacitor+core@9.2.0/node_modules/@capacitor/share"),
        .package(name: "CapawesomeCapacitorAppShortcuts", path: "../../../node_modules/.pnpm/@capawesome+capacitor-app-shortcuts@8.0.2_patch_hash=2581c86d60ce7892c0b3136523994591d2_b23df998261f09c9712344f817dc6a69/node_modules/@capawesome/capacitor-app-shortcuts"),
        .package(name: "CapawesomeCapacitorClipboard", path: "../../../node_modules/.pnpm/@capawesome+capacitor-clipboard@0.1.2_patch_hash=729c6071cbf0e196e2212b015677cdd162c287_4a10dfbb08bc4b4443911b6e9a07f154/node_modules/@capawesome/capacitor-clipboard"),
        .package(name: "CapawesomeCapacitorScreenOrientation", path: "../../../node_modules/.pnpm/@capawesome+capacitor-screen-orientation@8.0.4_patch_hash=553715b02413090d0d1cbc8d8039e_e1d4f1d0634ddaf546071afec0678c4a/node_modules/@capawesome/capacitor-screen-orientation"),
        .package(name: "CapawesomeCapacitorSettingsLauncher", path: "../../../node_modules/.pnpm/@capawesome+capacitor-settings-launcher@0.1.2_@capacitor+core@9.2.0/node_modules/@capawesome/capacitor-settings-launcher"),
        .package(name: "CapawesomeCapacitorVolume", path: "../../../node_modules/.pnpm/@capawesome+capacitor-volume@0.1.3_@capacitor+core@9.2.0/node_modules/@capawesome/capacitor-volume")
    ],
    targets: [
        .target(
            name: "CapApp-SPM",
            dependencies: [
                .product(name: "OpenTubeXFFmpeg", package: "OpenTubeXFFmpeg"),
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "CapacitorCommunityKeepAwake", package: "CapacitorCommunityKeepAwake"),
                .product(name: "CapacitorCommunityScreenBrightness", package: "CapacitorCommunityScreenBrightness"),
                .product(name: "CapacitorApp", package: "CapacitorApp"),
                .product(name: "CapacitorBrowser", package: "CapacitorBrowser"),
                .product(name: "CapacitorDevice", package: "CapacitorDevice"),
                .product(name: "CapacitorFilesystem", package: "CapacitorFilesystem"),
                .product(name: "CapacitorHaptics", package: "CapacitorHaptics"),
                .product(name: "CapacitorLocalNotifications", package: "CapacitorLocalNotifications"),
                .product(name: "CapacitorShare", package: "CapacitorShare"),
                .product(name: "CapawesomeCapacitorAppShortcuts", package: "CapawesomeCapacitorAppShortcuts"),
                .product(name: "CapawesomeCapacitorClipboard", package: "CapawesomeCapacitorClipboard"),
                .product(name: "CapawesomeCapacitorScreenOrientation", package: "CapawesomeCapacitorScreenOrientation"),
                .product(name: "CapawesomeCapacitorSettingsLauncher", package: "CapawesomeCapacitorSettingsLauncher"),
                .product(name: "CapawesomeCapacitorVolume", package: "CapawesomeCapacitorVolume")
            ]
        )
    ]
)
