import AVFoundation

/// Plays YouTube's HLS manifest with its captions. YouTube serves captions as
/// separate WebVTT files, which AVPlayer only shows as subtitle renditions of
/// the manifest. This serves the manifest through a resource loader and adds
/// a rendition for each caption track, so they show in the player's subtitle menu.
/// Automatic captions are only timed right as SRT, which this converts to WebVTT.
final class CaptionedHLS: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
    static let scheme = "opentubex-hls"
    /// Without persistent cookies or a disk cache, like the app's other requests
    private static let session = URLSession(configuration: .ephemeral)
    let asset: AVURLAsset
    private let manifest: URL
    private let captions: [Caption]
    private let duration: Double
    private let queue = DispatchQueue(label: "org.opentubex.hls")
    /// The downloads that requests of the player wait for, only used on `queue`
    private var downloads: [ObjectIdentifier: URLSessionDataTask] = [:]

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
            load(manifest, for: loadingRequest) { [self] result in
                switch result {
                case .success(let (text, base)):
                    // Relative references resolve against where the manifest came from, not this loader's URL.
                    respond(loadingRequest, with: Self.master(text, captions: captions, base: base))
                case .failure(let error):
                    loadingRequest.finishLoading(with: error)
                }
            }
            return true
        }
        if url.path.hasPrefix("/captions/"), let index = Int(url.deletingPathExtension().lastPathComponent), captions.indices.contains(index) {
            let caption = captions[index].url
            guard let source = URLComponents(string: caption), source.queryItems?.contains(URLQueryItem(name: "fmt", value: "srt")) == true,
                  let sourceURL = source.url else {
                respond(loadingRequest, with: Self.captionPlaylist(url: caption, duration: duration))
                return true
            }
            load(sourceURL, for: loadingRequest) { [self] result in
                // AVPlayer only takes playlists from a resource loader, so the playlist contains the captions.
                let converted = (try? result.get()).map { text, _ in
                    "data:text/vtt;base64,\(Data(Self.webVTT(fromSRT: text).utf8).base64EncodedString())"
                }
                // YouTube's WebVTT is better than no captions.
                let segment = converted ?? caption.replacingOccurrences(of: "fmt=srt", with: "fmt=vtt")
                respond(loadingRequest, with: Self.captionPlaylist(url: segment, duration: duration))
            }
            return true
        }
        return false
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        downloads.removeValue(forKey: ObjectIdentifier(loadingRequest))?.cancel()
    }

    private func load(_ url: URL, for request: AVAssetResourceLoadingRequest, then handle: @escaping (Result<(String, URL), Error>) -> Void) {
        let id = ObjectIdentifier(request)
        let download = Self.session.dataTask(with: url) { [self] data, response, error in
            queue.async { [self] in
                // The player no longer waits for a canceled request.
                guard downloads.removeValue(forKey: id) != nil else { return }
                guard let data, error == nil, (response as? HTTPURLResponse)?.statusCode == 200 else {
                    handle(.failure(error ?? URLError(.badServerResponse)))
                    return
                }
                handle(.success((String(decoding: data, as: UTF8.self), response?.url ?? url)))
            }
        }
        downloads[id] = download
        download.resume()
    }

    private func respond(_ request: AVAssetResourceLoadingRequest, with text: String) {
        let data = Data(text.utf8)
        request.contentInformationRequest?.contentType = "public.m3u-playlist"
        request.contentInformationRequest?.contentLength = Int64(data.count)
        request.contentInformationRequest?.isByteRangeAccessSupported = false
        request.dataRequest?.respond(with: data)
        request.finishLoading()
    }

    /// The manifest with a subtitle rendition for each caption track, in the variants' `subs` group.
    /// The loader serves it from its own scheme, so relative references become absolute ones from `base`.
    static func master(_ manifest: String, captions: [Caption], base: URL) -> String {
        var lines: [String] = []
        var addedRenditions = false
        // HLS allows LF and CRLF line ends; Swift reads CRLF as one character.
        for rawLine in manifest.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "\n" || $0 == "\r\n" }) {
            let line = resolve(String(rawLine), base: base)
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

    /// A manifest line with its URI, or the URIs of its tag's `URI` attributes, made absolute.
    private static func resolve(_ line: String, base: URL) -> String {
        func absolute(_ uri: String) -> String {
            guard URL(string: uri)?.scheme == nil, let url = URL(string: uri, relativeTo: base) else { return uri }
            return url.absoluteString
        }
        if line.isEmpty { return line }
        guard line.hasPrefix("#") else { return absolute(line) }
        var result = ""
        var rest = Substring(line)
        while let start = rest.range(of: "URI=\""), let end = rest[start.upperBound...].firstIndex(of: "\"") {
            result += rest[..<start.upperBound] + absolute(String(rest[start.upperBound..<end]))
            rest = rest[end...]
        }
        return result + rest
    }

    /// Matches `srtToWebVtt` in src/youtubeSubtitle.js.
    static func webVTT(fromSRT text: String) -> String {
        let escaped = text.replacingOccurrences(of: "\u{FEFF}", with: "")
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
        return "WEBVTT\n\n" + escaped.replacingOccurrences(
            of: "(?m)^(\\d+:\\d{2}:\\d{2}),(\\d{3} --> \\d+:\\d{2}:\\d{2}),(\\d{3})", with: "$1.$2.$3", options: .regularExpression)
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
