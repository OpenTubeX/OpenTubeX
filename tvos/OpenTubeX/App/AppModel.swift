import SwiftUI

/// Starts the core and keeps what several screens show: the profiles, the
/// subscriptions and the playlists, which change with sync and on other screens.
@MainActor
final class AppModel: ObservableObject {
    enum State {
        case starting
        case ready
        case failed(String)
    }

    @Published private(set) var state: State = .starting
    @Published private(set) var profiles: [Profile] = []
    @Published private(set) var subscriptions: [Channel] = []
    @Published private(set) var playlists: [Playlist] = []
    @Published private(set) var syncStatus: SyncStatus?
    /// Counts the statuses `syncChanged` delivered, so that a reload that read
    /// the status before one of them does not replace it.
    private var syncStatusRevision = 0
    @Published private(set) var pairingState = PairingState(stage: "idle")
    @Published var toast: String?
    /// Increases whenever the active profile's data changes, so screens reload.
    @Published private(set) var libraryRevision = 0
    @Published private(set) var historyRevision = 0
    @Published private(set) var feedRevision = 0
    @Published var playing: Video?

    let core = CoreRuntime.shared
    private var toastTask: Task<Void, Never>?
    /// Changes with the active profile, so a reload that started before a switch keeps its data off screen.
    private var profileGeneration = 0

    var activeProfile: Profile? { profiles.first(where: \.isActive) }
    var subscribedIds: Set<String> { Set(subscriptions.map(\.id)) }

    struct PairingState: Decodable, Equatable {
        var stage: String
        var error: String?
        var verificationCode: String?
        var expiresAt: Double?
    }

    func start() async {
        core.onEvent = { [weak self] name, data in self?.handle(event: name, data: data) }
        do {
            _ = try await core.invoke("start")
            await Strings.shared.load()
            await reloadLibrary()
            state = .ready
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    func reloadLibrary() async {
        let generation = profileGeneration
        let syncRevision = syncStatusRevision
        async let profiles = try? core.invoke("profiles", as: [Profile].self)
        async let subscriptions = try? core.invoke("subscriptions", as: [Channel].self)
        async let playlists = try? core.invoke("playlists", as: [Playlist].self)
        async let sync = try? core.invoke("syncStatus", as: SyncStatus.self)
        let results = await (profiles, subscriptions, playlists, sync)
        guard generation == profileGeneration else { return }
        self.profiles = results.0 ?? self.profiles
        self.subscriptions = results.1 ?? self.subscriptions
        self.playlists = results.2 ?? self.playlists
        if syncRevision == syncStatusRevision { self.syncStatus = results.3 ?? self.syncStatus }
    }

    private func handle(event: String, data: Data) {
        switch event {
        case "toast":
            if let message = (try? JSONDecoder().decode([String: String].self, from: data))?["message"] { show(message) }
        case "pairingChanged":
            if let state = try? JSONDecoder().decode(PairingState.self, from: data) { pairingState = state }
            Task { await reloadLibrary() }
        case "syncChanged":
            // Such as the result of the sync that starts with the app
            if let status = try? JSONDecoder().decode(SyncStatus.self, from: data) {
                syncStatusRevision += 1
                syncStatus = status
            }
        case "localeChanged":
            Task { await Strings.shared.load() }
        case "historyChanged":
            historyRevision += 1
        case "feedChanged":
            feedRevision += 1
        case "profileChanged":
            profileGeneration += 1
            libraryRevision += 1
            historyRevision += 1
            feedRevision += 1
            Task { await reloadLibrary() }
        default:
            libraryRevision += 1
            Task { await reloadLibrary() }
        }
    }

    func show(_ message: String) {
        toast = message
        toastTask?.cancel()
        toastTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            toast = nil
        }
    }

    /// Runs an action of the core and shows its error, if any.
    func perform(_ action: @escaping () async throws -> Void) {
        Task {
            do {
                try await action()
            } catch {
                show(error.localizedDescription)
            }
        }
    }

    func switchProfile(_ profile: Profile) {
        profileGeneration += 1
        perform {
            self.profiles = try await self.core.invoke("switchProfile", ["id": profile.id], as: [Profile].self)
        }
    }

    func subscribe(_ channel: Channel) {
        perform {
            struct Input: Encodable { let id: String; let name: String; let thumbnail: String?; let handle: String? }
            _ = try await self.core.invoke("subscribe", Input(id: channel.id, name: channel.name, thumbnail: channel.thumbnail, handle: channel.handle))
            await self.reloadLibrary()
        }
    }

    func unsubscribe(_ channelId: String) {
        perform {
            _ = try await self.core.invoke("unsubscribe", ["id": channelId])
            await self.reloadLibrary()
        }
    }

    func addToPlaylist(_ playlistId: String, _ video: Video) {
        perform {
            struct Input: Encodable { let playlistId: String; let video: Video }
            _ = try await self.core.invoke("addToPlaylist", Input(playlistId: playlistId, video: video))
            await self.reloadLibrary()
        }
    }

    func removeFromPlaylist(_ playlistId: String, _ videoId: String) {
        perform {
            _ = try await self.core.invoke("removeFromPlaylist", ["playlistId": playlistId, "videoId": videoId])
            await self.reloadLibrary()
        }
    }

    func removeFromHistory(_ videoId: String) {
        perform {
            _ = try await self.core.invoke("removeFromHistory", ["id": videoId])
        }
    }

    func syncNow() {
        perform {
            let status = try await self.core.invoke("syncNow", as: SyncStatus.self)
            self.syncStatusRevision += 1
            self.syncStatus = status
        }
    }

    func disconnectSync() {
        perform {
            let status = try await self.core.invoke("syncDisconnect", as: SyncStatus.self)
            self.syncStatusRevision += 1
            self.syncStatus = status
        }
    }

    /// Tells the core the app left or returned to the screen, so it saves and resumes work.
    func scenePhaseChanged(_ phase: ScenePhase) {
        guard case .ready = state else { return }
        switch phase {
        case .background: Task { _ = try? await core.invoke("visibility", ["visible": false]) }
        case .active: Task { _ = try? await core.invoke("visibility", ["visible": true]) }
        default: break
        }
    }
}
