// swift-tools-version: 5.9
import PackageDescription

// FFmpegKit's maintained full GPL build supplies the same post-processors and
// encoders used by download templates on desktop and Android.
let release = "https://github.com/sk3llo/ffmpeg_kit_flutter/releases/download/9.1.1-full-gpl"
let frameworks: [(String, String)] = [
    ("ffmpegkit", "47e647eba7c0bdf93aa9584fc30168b6b67006c0f58dc45da636d8a1904dbd54"),
    ("libavcodec", "8ff002ecac87e0322402875a4d573d71f8dfa54cc3eecb485373adeae60c5b41"),
    ("libavdevice", "39962f58245a80468e86a4c9f35e14e65704adda39a788c303665a89aca84d0a"),
    ("libavfilter", "68cf093271a02a14db11406d941b66abf651be0284466f5a86e12c5ddbfd7668"),
    ("libavformat", "19fb96ddf60ea6f42e433813b55571a6e12324f7ca4a2a6326e6099f109fba05"),
    ("libavutil", "327f39116c8409af36b8b87b584ea8151bcc8c9d908a1d6f8327d9c010231a3e"),
    ("libswresample", "107af352d07de4722b727d5abb0d2c633ad57c638ca85263b0ca031e266212d4"),
    ("libswscale", "83ffbbb9e1bd6f44ff1102b8f00cca21d6fc0c74b431005edd2428edfc6caf51"),
]

let package = Package(
    name: "OpenTubeXFFmpeg",
    platforms: [.iOS("17.4")],
    products: [.library(name: "OpenTubeXFFmpeg", targets: frameworks.map { $0.0 })],
    targets: frameworks.map { name, checksum in
        .binaryTarget(name: name, url: "\(release)/\(name).xcframework.zip", checksum: checksum)
    }
)
