import Foundation

// The shapes the core's API returns, see `src/tvos/core.js`.

struct Video: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var title: String
    var author: String?
    var authorId: String?
    var lengthSeconds: Double?
    var viewCount: Int?
    /// Such as "1.2M views", in the interface language
    var viewCountText: String?
    /// Milliseconds since 1970
    var published: Double?
    /// Such as "2 days ago", in the interface language
    var publishedText: String?
    var liveNow: Bool?
    var isUpcoming: Bool?
    var thumbnail: String?
    /// The position the profile stopped watching at, in seconds
    var watchProgress: Double?

    var thumbnailURL: URL? { thumbnail.flatMap(URL.init(string:)) }
    var isLive: Bool { liveNow == true }

    /// How much of the video the profile watched, from 0 to 1, when it started it.
    var progress: Double? {
        guard let watchProgress, let lengthSeconds, lengthSeconds > 0, watchProgress > 0 else { return nil }
        return min(1, watchProgress / lengthSeconds)
    }
}

struct Channel: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var name: String
    var thumbnail: String?
    var subscriberCount: Int?
    var handle: String?

    var thumbnailURL: URL? { thumbnail.flatMap(URL.init(string:)) }
}

struct Playlist: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var title: String
    var author: String?
    var videoCount: Int?
    var thumbnail: String?
    /// Whether the playlist is one of the profile's own, kept in the library
    var isUserPlaylist: Bool?

    var thumbnailURL: URL? { thumbnail.flatMap(URL.init(string:)) }
}

/// One entry of a list that mixes videos, channels and playlists, such as search results.
enum ListItem: Codable, Hashable, Identifiable, Sendable {
    case video(Video)
    case channel(Channel)
    case playlist(Playlist)

    var id: String {
        switch self {
        case .video(let video): "video:\(video.id)"
        case .channel(let channel): "channel:\(channel.id)"
        case .playlist(let playlist): "playlist:\(playlist.id)"
        }
    }

    private enum CodingKeys: String, CodingKey { case type }

    init(from decoder: Decoder) throws {
        let type = try decoder.container(keyedBy: CodingKeys.self).decode(String.self, forKey: .type)
        switch type {
        case "channel": self = .channel(try Channel(from: decoder))
        case "playlist": self = .playlist(try Playlist(from: decoder))
        default: self = .video(try Video(from: decoder))
        }
    }

    func encode(to encoder: Encoder) throws {
        switch self {
        case .video(let video): try video.encode(to: encoder)
        case .channel(let channel): try channel.encode(to: encoder)
        case .playlist(let playlist): try playlist.encode(to: encoder)
        }
    }
}

/// A page of a list, with the token for the next one.
struct Page<Item: Codable & Sendable>: Codable, Sendable {
    var items: [Item]
    var continuation: String?
}

struct ChannelPage: Codable, Sendable {
    var channel: Channel
    var banner: String?
    var description: String?
    var videos: Page<Video>
    var isSubscribed: Bool
}

struct PlaylistPage: Codable, Sendable {
    var playlist: Playlist
    var videos: Page<Video>
}

struct Caption: Codable, Hashable, Sendable {
    var url: String
    var label: String
    var languageCode: String
    var isAutomatic: Bool?
}

struct Chapter: Codable, Hashable, Sendable {
    var title: String
    var startSeconds: Double
}

/// What the player needs for a video.
struct Playback: Codable, Sendable {
    var video: Video
    var description: String?
    /// YouTube's HLS manifest, which AVPlayer plays with every quality
    var hlsUrl: String?
    /// A stream with both audio and video, when there is no manifest
    var muxedUrl: String?
    var captions: [Caption]
    var chapters: [Chapter]
    var related: [Video]
    /// Where to continue, from the watch history
    var resumeSeconds: Double?
    var playNext: Bool
    var isSubscribed: Bool
}

struct Profile: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var name: String
    var bgColor: String?
    var textColor: String?
    var isActive: Bool
}

struct SyncStatus: Codable, Sendable {
    var configured: Bool
    var serverUrl: String?
    var state: String
    var lastSync: Double?
    var error: String?
}

struct Pairing: Codable, Sendable {
    /// What the other device scans or opens to approve this one
    var url: String
    /// The code the user compares on both devices
    var code: String
}
