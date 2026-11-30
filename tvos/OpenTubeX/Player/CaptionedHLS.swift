import AVFoundation

/// Plays YouTube's HLS manifest with its captions. YouTube serves captions as
/// separate WebVTT files, which AVPlayer only shows as subtitle renditions of
/// the manifest. This serves the manifest through a resource loader and adds
/// a rendition for each caption track, so they show in the player's subtitle menu.
final class CaptionedHLS: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
    static let scheme = "opentubex-hls"
    let asset: AVURLAsset
    private let manifest: URL
    private let captions: [Caption]
    private let duration: Double
    private let queue = DispatchQueue(label: "org.opentubex.hls")

    init(manifest: URL, captions: [Caption], duration: Double) {
        self.manifest = manifest
        self.captions = captions
        self.duration = duration
        asset = AVURLAsset(url: URL(string: "\(Self.scheme)://video/master.m3u8")!)
        super.init()
        asset.resourceLoader.setDelegate(self, queue: queue)
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        guard let url = loadingRequest.request.url, url.scheme == Self.scheme else { return false }
        if url.path == "/master.m3u8" {
            URLSession.shared.dataTask(with: manifest) { [self] data, response, error in
                guard let data, error == nil, (response as? HTTPURLResponse)?.statusCode == 200 else {
                    loadingRequest.finishLoading(with: error ?? URLError(.badServerResponse))
                    return
                }
                respond(loadingRequest, with: Data(Self.master(String(decoding: data, as: UTF8.self), captions: captions).utf8))
            }.resume()
            return true
        }
        if url.path.hasPrefix("/captions/"), let index = Int(url.deletingPathExtension().lastPathComponent), captions.indices.contains(index) {
            respond(loadingRequest, with: Data(Self.captionPlaylist(url: captions[index].url, duration: duration).utf8))
            return true
        }
        return false
    }

    private func respond(_ request: AVAssetResourceLoadingRequest, with data: Data) {
        request.contentInformationRequest?.contentType = "public.m3u-playlist"
        request.contentInformationRequest?.contentLength = Int64(data.count)
        request.contentInformationRequest?.isByteRangeAccessSupported = false
        request.dataRequest?.respond(with: data)
        request.finishLoading()
    }

    /// The manifest with a subtitle rendition for each caption track, in the variants' `subs` group.
    static func master(_ manifest: String, captions: [Caption]) -> String {
        var lines: [String] = []
        var addedRenditions = false
        for line in manifest.split(separator: "\n", omittingEmptySubsequences: false).map(String.init) {
            if line.hasPrefix("#EXT-X-STREAM-INF:") {
                if !addedRenditions {
                    lines += captions.enumerated().map { index, caption in
                        let name = caption.label.replacingOccurrences(of: "\"", with: "'")
                        let language = caption.languageCode.replacingOccurrences(of: "\"", with: "")
                        return "#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"subs\",NAME=\"\(name)\",LANGUAGE=\"\(language)\",AUTOSELECT=NO,DEFAULT=NO,URI=\"\(scheme)://video/captions/\(index).m3u8\""
                    }
                    addedRenditions = true
                }
                lines.append(line + ",SUBTITLES=\"subs\"")
            } else {
                lines.append(line)
            }
        }
        return lines.joined(separator: "\n")
    }

    /// A playlist with the whole WebVTT file as its one segment.
    static func captionPlaylist(url: String, duration: Double) -> String {
        let length = max(1, duration.rounded(.up))
        return """
        #EXTM3U
        #EXT-X-VERSION:3
        #EXT-X-TARGETDURATION:\(Int(length))
        #EXT-X-MEDIA-SEQUENCE:0
        #EXT-X-PLAYLIST-TYPE:VOD
        #EXTINF:\(length),
        \(url)
        #EXT-X-ENDLIST

        """
    }
}
