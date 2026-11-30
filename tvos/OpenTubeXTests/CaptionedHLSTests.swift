import XCTest
@testable import OpenTubeX

/// AVPlayer only shows captions that the manifest lists as subtitle renditions.
final class CaptionedHLSTests: XCTestCase {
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
        let lines = CaptionedHLS.master(manifest, captions: [caption]).split(separator: "\n").map(String.init)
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

    func testCaptionPlaylistCoversTheWholeVideo() {
        let playlist = CaptionedHLS.captionPlaylist(url: caption.url, duration: 212.4)
        XCTAssertTrue(playlist.contains("#EXT-X-TARGETDURATION:213\n"))
        XCTAssertTrue(playlist.contains("#EXTINF:213.0,\n\(caption.url)\n#EXT-X-ENDLIST"))
    }
}
