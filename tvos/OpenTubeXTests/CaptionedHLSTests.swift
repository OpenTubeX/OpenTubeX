import XCTest
@testable import OpenTubeX

/// AVPlayer only shows captions that the manifest lists as subtitle renditions.
final class CaptionedHLSTests: XCTestCase {
    private let base = URL(string: "https://manifest.googlevideo.com/api/manifest/hls_variant/id/1/file/index.m3u8")!
    private let caption = Caption(url: "https://www.youtube.com/api/timedtext?v=x&lang=de&fmt=vtt", label: "Deutsch \"automatisch\"", languageCode: "de", isAutomatic: true)

    func testAddsTheCaptionsToEveryVariant() {
        let manifest = """
        #EXTM3U
        #EXT-X-INDEPENDENT-SEGMENTS
        #EXT-X-MEDIA:URI="https://manifest.googlevideo.com/audio.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="Default",DEFAULT=YES
        #EXT-X-STREAM-INF:BANDWIDTH=310801,CODECS="avc1.4D4015,mp4a.40.5",RESOLUTION=426x240,AUDIO="234"
        https://manifest.googlevideo.com/240.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=813450,CODECS="avc1.4D401E,mp4a.40.2",RESOLUTION=640x360,AUDIO="234"
        https://manifest.googlevideo.com/360.m3u8
        """
        let lines = CaptionedHLS.master(manifest, captions: [caption], base: base).split(separator: "\n").map(String.init)
        let renditions = lines.filter { $0.hasPrefix("#EXT-X-MEDIA:TYPE=SUBTITLES") }
        XCTAssertEqual(renditions, [
            "#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"subs\",NAME=\"Deutsch 'automatisch'\",LANGUAGE=\"de\",AUTOSELECT=NO,DEFAULT=NO,URI=\"opentubex-hls://video/captions/0.m3u8\"",
        ])
        // The renditions come before the variants that refer to them.
        XCTAssertLessThan(lines.firstIndex(of: renditions[0])!, lines.firstIndex { $0.hasPrefix("#EXT-X-STREAM-INF") }!)
        let variants = lines.filter { $0.hasPrefix("#EXT-X-STREAM-INF") }
        XCTAssertEqual(variants.count, 2)
        XCTAssertTrue(variants.allSatisfy { $0.hasSuffix(",SUBTITLES=\"subs\"") })
        XCTAssertTrue(lines.contains("https://manifest.googlevideo.com/360.m3u8"))
    }

    func testResolvesRelativeReferencesInCrlfManifests() {
        // The loader serves the manifest from its own scheme, where relative references would not load.
        let manifest = [
            "#EXTM3U",
            "#EXT-X-MEDIA:URI=\"audio/234.m3u8\",TYPE=AUDIO,GROUP-ID=\"234\",NAME=\"Default\"",
            "#EXT-X-STREAM-INF:BANDWIDTH=310801,AUDIO=\"234\"",
            "240.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=813450,AUDIO=\"234\"",
            "https://other.googlevideo.com/360.m3u8?a=1",
            "",
        ].joined(separator: "\r\n")
        let lines = CaptionedHLS.master(manifest, captions: [caption], base: base).split(separator: "\n").map(String.init)
        XCTAssertTrue(lines.contains("#EXT-X-MEDIA:URI=\"https://manifest.googlevideo.com/api/manifest/hls_variant/id/1/file/audio/234.m3u8\",TYPE=AUDIO,GROUP-ID=\"234\",NAME=\"Default\""))
        XCTAssertTrue(lines.contains("https://manifest.googlevideo.com/api/manifest/hls_variant/id/1/file/240.m3u8"))
        XCTAssertTrue(lines.contains("https://other.googlevideo.com/360.m3u8?a=1"))
        XCTAssertEqual(lines.filter { $0.hasPrefix("#EXT-X-MEDIA:TYPE=SUBTITLES") }.count, 1)
        XCTAssertEqual(lines.filter { $0.hasSuffix(",SUBTITLES=\"subs\"") }.count, 2)
    }

    func testConvertsSrtToWebVTT() {
        XCTAssertEqual(CaptionedHLS.webVTT(fromSRT: "1\n00:00:01,000 --> 00:00:02,500\n10,000 < 20,000 & more\n"),
                       "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\n10,000 &lt; 20,000 &amp; more\n")
    }

    func testCaptionPlaylistCoversTheWholeVideo() {
        let playlist = CaptionedHLS.captionPlaylist(url: caption.url, duration: 212.4)
        XCTAssertTrue(playlist.contains("#EXT-X-TARGETDURATION:213\n"))
        XCTAssertTrue(playlist.contains("#EXTINF:213.0,\n\(caption.url)\n#EXT-X-ENDLIST"))
    }
}
