import Foundation

/// The app's strings, from the shared locales in `static/locales`, which Weblate
/// translates. The core returns them in the interface language; the English text
/// shows until it has.
enum L: String, CaseIterable {
    case subscriptions = "Subscriptions.Subscriptions"
    case subscriptionsEmpty = "Channels.Empty"
    case feedEmpty = "Subscriptions.Empty Channels"
    case search = "Search Bar.Search"
    case searchResults = "Search Filters.Search Results"
    case channels = "Channels.Channels"
    case history = "History.History"
    case historyEmpty = "History.Your history list is currently empty."
    case playlists = "Playlists"
    case playlist = "Playlist.Playlist"
    case settings = "Settings.Settings"
    case refresh = "Theme Discovery.Refresh"
    case retry = "Storage Startup Error.Retry"
    case loadMore = "Subscriptions.Load More Videos"
    case subscribe = "Channel.Subscribe"
    case unsubscribe = "Channel.Unsubscribe"
    case upNext = "Up Next"
    case description = "Description.Title"
    case continueWatching = "Home Page.Continue watching"
    case watchLater = "Home Widgets.Watch Later"
    case addToPlaylist = "User Playlists.Add to Playlist"
    case removeFromPlaylist = "User Playlists.Remove from Playlist"
    case removeFromHistory = "Video.Remove From History"
    case live = "Global.Live"
    case videos = "Global.Videos"
    case cancel = "Cancel"
    case close = "Close"
    case profiles = "Settings.Sync Settings.Profiles"
    case profileSelect = "Profile.Profile Select"
    case sync = "Settings.Sync Settings.Sync Settings"
    case syncNow = "Settings.Sync Settings.Sync Now"
    case lastSynced = "Settings.Sync Settings.Last synced"
    case disconnect = "Settings.Sync Settings.Disconnect"
    case serverUrl = "Settings.Sync Settings.Server URL"
    case pairWithExistingDevice = "Settings.Sync Settings.Pair With Existing Device"
    case creatingPairingCode = "Settings.Sync Settings.Creating Pairing Code"
    case pairingExpires = "Settings.Sync Settings.Pairing Expires"
    case completingPairing = "Settings.Sync Settings.Completing Pairing"
    case comparePairingCodes = "Settings.Sync Settings.Compare Pairing Codes"
    case pairingCodeMatchHint = "Settings.Sync Settings.Pairing Code Match Hint"
    case pairingCompleted = "Settings.Sync Settings.Pairing Completed"
    case pairingFailed = "Settings.Sync Settings.Pairing Failed"
    case tryAgain = "Settings.Sync Settings.Try Again"
    case pairingHint = "Settings.Sync Settings.Scan Pairing Code"
    case pairingWarning = "Settings.Sync Settings.Pairing QR Warning"
    case pairingCodesMatch = "Settings.Sync Settings.Pairing Codes Match"
    case subtitles = "Search Listing.Label.Subtitles"
    case off = "Global.Off"
    case about = "About.About"
    case loadingFailed = "Storage Startup Error.Title"

    /// The English text, from `static/locales/en-US.yaml`, for before the core started.
    var english: String {
        switch self {
        case .subscriptions: "Subscriptions"
        case .subscriptionsEmpty: "Your channel list is currently empty."
        case .feedEmpty: "Your subscribed channels currently do not have any videos."
        case .search: "Search"
        case .searchResults: "Search Results"
        case .channels: "Channels"
        case .history: "History"
        case .historyEmpty: "Your history list is currently empty."
        case .playlists: "Playlists"
        case .playlist: "Playlist"
        case .settings: "Settings"
        case .refresh: "Refresh"
        case .retry: "Retry"
        case .loadMore: "Load More Videos"
        case .subscribe: "Subscribe"
        case .unsubscribe: "Unsubscribe"
        case .upNext: "Up Next"
        case .description: "Description"
        case .continueWatching: "Continue watching"
        case .watchLater: "Watch Later"
        case .addToPlaylist: "Add to Playlist"
        case .removeFromPlaylist: "Remove from Playlist"
        case .removeFromHistory: "Remove From History"
        case .live: "Live"
        case .videos: "Videos"
        case .cancel: "Cancel"
        case .close: "Close"
        case .profiles: "Profiles"
        case .profileSelect: "Profile Select"
        case .sync: "Sync"
        case .syncNow: "Sync now"
        case .lastSynced: "Last synced: {date}"
        case .disconnect: "Disconnect"
        case .serverUrl: "Sync server URL"
        case .pairWithExistingDevice: "Pair with an existing device"
        case .creatingPairingCode: "Creating a secure pairing code…"
        case .pairingExpires: "Pairing code expires at {time}."
        case .completingPairing: "Completing device pairing…"
        case .comparePairingCodes: "Compare pairing codes"
        case .pairingCodeMatchHint: "Confirm only if this code matches the code on your existing device."
        case .pairingCompleted: "Device pairing completed"
        case .pairingFailed: "Device pairing failed. Try again with a new code."
        case .tryAgain: "Try again"
        case .pairingHint: "On an already connected device, open \"Pair another device\" and scan this code."
        case .pairingWarning: "Show this code only to the trusted, already connected device that will approve this request. It expires after two minutes."
        case .pairingCodesMatch: "Codes match"
        case .subtitles: "Subtitles"
        case .off: "Off"
        case .about: "About"
        case .loadingFailed: "Could not load app data"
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
        // vue-i18n returns the key itself for a missing message.
        messages = response.messages.filter { $0.key != $0.value }
        locale = Locale(identifier: response.locale)
    }

    func text(_ key: L, _ values: [String: String] = [:]) -> String {
        var text = messages[key.rawValue] ?? key.english
        for (name, value) in values { text = text.replacingOccurrences(of: "{\(name)}", with: value) }
        return text
    }
}

/// A translated string, for views.
@MainActor
func t(_ key: L, _ values: [String: String] = [:]) -> String {
    Strings.shared.text(key, values)
}
