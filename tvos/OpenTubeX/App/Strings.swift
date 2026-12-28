import Foundation

/// The app's strings, from the shared locales in `static/locales`, which Crowdin
/// translates. The core returns them in the interface language.
enum L: String, CaseIterable {
    case subscriptions = "Subscriptions.Subscriptions"
    case subscriptionsEmpty = "Channels.Empty"
    case feedEmpty = "Subscriptions.Empty Channels"
    case search = "Search Bar.Search"
    case channels = "Channels.Channels"
    case history = "History.History"
    case historyEmpty = "History.Your history list is currently empty."
    case playlists = "Playlists"
    case playlist = "Playlist.Playlist"
    case settings = "Settings.Settings"
    case refresh = "Theme Discovery.Refresh"
    case loadMore = "Theme Discovery.Load More"
    case retry = "Storage Startup Error.Retry"
    case subscribe = "Channel.Subscribe"
    case unsubscribe = "Channel.Unsubscribe"
    case upNext = "Up Next"
    case continueWatching = "Home Page.Continue watching"
    case addToPlaylist = "User Playlists.Add to Playlist"
    case removeFromPlaylist = "User Playlists.Remove from Playlist"
    case removeFromHistory = "Video.Remove From History"
    case live = "Global.Live"
    case videos = "Global.Videos"
    case cancel = "Cancel"
    case close = "Close"
    case profileSelect = "Profile.Profile Select"
    case sync = "Settings.Sync Settings.Sync Settings"
    case syncNow = "Settings.Sync Settings.Sync Now"
    case lastSynced = "Settings.Sync Settings.Last synced"
    case disconnect = "Settings.Sync Settings.Disconnect"
    case serverUrl = "Settings.Sync Settings.Server URL"
    case pairWithExistingDevice = "Settings.Sync Settings.Pair With Existing Device"
    case pairingExpires = "Settings.Sync Settings.Pairing Expires"
    case completingPairing = "Settings.Sync Settings.Completing Pairing"
    case comparePairingCodes = "Settings.Sync Settings.Compare Pairing Codes"
    case pairingCodeMatchHint = "Settings.Sync Settings.Pairing Code Match Hint"
    case pairingCompleted = "Settings.Sync Settings.Pairing Completed"
    case pairingFailed = "Settings.Sync Settings.Pairing Failed"
    case pairingHint = "Settings.Sync Settings.Scan Pairing Code"
    case pairingWarning = "Settings.Sync Settings.Pairing QR Warning"
    case pairingCodesMatch = "Settings.Sync Settings.Pairing Codes Match"
    case about = "About.About"
    case loadingFailed = "Storage Startup Error.Title"

    /// The English text of the strings that show when the core could not start.
    var fallback: String {
        switch self {
        case .loadingFailed: "Could not load app data"
        case .retry: "Retry"
        default: rawValue
        }
    }
}

/// The translations the core returned, for the interface language.
@MainActor
final class Strings: ObservableObject {
    static let shared = Strings()
    @Published private(set) var messages: [String: String] = [:]
    @Published private(set) var locale = Locale.current

    struct Response: Decodable {
        let locale: String
        let messages: [String: String]
    }

    func load() async {
        guard let response = try? await CoreRuntime.shared.invoke("messages", ["keys": L.allCases.map(\.rawValue)], as: Response.self) else { return }
        messages = response.messages
        locale = Locale(identifier: response.locale)
    }

    func text(_ key: L, _ values: [String: String] = [:]) -> String {
        var text = messages[key.rawValue] ?? key.fallback
        for (name, value) in values { text = text.replacingOccurrences(of: "{\(name)}", with: value) }
        return text
    }
}

/// A translated string, for views.
@MainActor
func t(_ key: L, _ values: [String: String] = [:]) -> String {
    Strings.shared.text(key, values)
}
