import SwiftUI

/// The subscriptions' newest videos, from the feed cache the other apps share through sync.
struct FeedView: View {
    @EnvironmentObject private var app: AppModel
    @StateObject private var loader = Loader<[Video]> { try await FeedView.load(refresh: false) }

    struct Feed: Decodable {
        let items: [Video]
    }

    static func load(refresh: Bool) async throws -> [Video] {
        try await CoreRuntime.shared.invoke("feed", ["refresh": refresh], as: Feed.self).items
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 40) {
                HStack {
                    SectionTitle(text: t(.subscriptions))
                    Button {
                        Task {
                            // A failed refresh keeps the feed on screen and says why.
                            do {
                                loader.state = .loaded(try await FeedView.load(refresh: true))
                            } catch {
                                app.show(error.localizedDescription)
                            }
                        }
                    } label: {
                        Label(t(.refresh), systemImage: "arrow.clockwise")
                    }
                }
                LoaderView(loader: loader) { videos in
                    if app.subscriptions.isEmpty {
                        MessageView(message: t(.subscriptionsEmpty))
                    } else if videos.isEmpty {
                        MessageView(message: t(.feedEmpty))
                    } else {
                        VideoGrid(videos: videos)
                    }
                }
            }
            .padding(.vertical, 40)
        }
        .task { await loader.reload() }
        // Sync, subscribing and watching change the feed and its progress bars.
        .onChange(of: app.feedRevision) { Task { await loader.reload(showLoading: false) } }
        .onChange(of: app.historyRevision) { Task { await loader.reload(showLoading: false) } }
    }
}

/// Search with tvOS's keyboard and YouTube's suggestions.
struct SearchView: View {
    @State private var query = ""
    @State private var suggestions: [String] = []
    @State private var results: [ListItem] = []
    @State private var continuation: String?
    @State private var loading = false
    /// Whether the last page added nothing that asks for the next one as it comes into view, as the block lists can hide all of it.
    @State private var stalled = false
    @State private var pageError: String?
    @State private var error: String?
    /// Changes with the query, so pages of an earlier query are dropped.
    @State private var generation = 0

    struct Results: Decodable {
        let items: [ListItem]
        let continuation: String?
    }

    var body: some View {
        ScrollView {
            if let error {
                MessageView(message: error) {
                    Button(t(.retry)) { Task { await search(query.trimmingCharacters(in: .whitespaces), generation) } }
                }
            } else {
                ItemGrid(items: results) { loadMore() }
                    .padding(.vertical, 40)
                if stalled, continuation != nil { LoadMoreButton(error: pageError, action: loadMore) }
            }
            if loading { ProgressView() }
        }
        .searchable(text: $query)
        #if DEBUG
        .onAppear { if query.isEmpty, let text = UserDefaults.standard.string(forKey: "query") { query = text } }
        #endif
        .searchSuggestions {
            ForEach(suggestions, id: \.self) { suggestion in
                Text(suggestion).searchCompletion(suggestion)
            }
        }
        .task(id: query) {
            generation += 1
            let owner = generation
            loading = false
            // The next page of the previous query does not belong to this one.
            continuation = nil
            // Suggestions while typing, then the results once the query settles.
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            let text = query.trimmingCharacters(in: .whitespaces)
            guard !text.isEmpty else {
                results = []
                suggestions = []
                continuation = nil
                error = nil
                return
            }
            suggestions = (try? await CoreRuntime.shared.invoke("searchSuggestions", ["query": text], as: [String].self)) ?? []
            await search(text, owner)
        }
    }

    private func search(_ text: String, _ owner: Int) async {
        // Retry stays enabled while its search runs, as a disabled button would lose the focus.
        guard owner == generation, !loading else { return }
        loading = true
        defer { if owner == generation { loading = false } }
        do {
            let response = try await CoreRuntime.shared.invoke("search", ["query": text], as: Results.self)
            guard owner == generation else { return }
            results = response.items
            continuation = response.continuation
            stalled = results.isEmpty
            pageError = nil
            error = nil
        } catch is CancellationError {
        } catch {
            guard owner == generation else { return }
            self.error = error.localizedDescription
        }
    }

    private func loadMore() {
        // The token stays until its page arrives, so a failed page loads again when the end comes back into view.
        guard let token = continuation, !loading else { return }
        let owner = generation
        loading = true
        Task {
            defer { if owner == generation { loading = false } }
            do {
                let response = try await CoreRuntime.shared.invoke("searchMore", ["continuation": token], as: Results.self)
                guard owner == generation else { return }
                let known = Set(results.map(\.id))
                let added = response.items.filter { !known.contains($0.id) }
                results += added
                continuation = response.continuation
                stalled = added.isEmpty
                pageError = nil
            } catch {
                guard owner == generation else { return }
                stalled = true
                pageError = error.localizedDescription
            }
        }
    }
}

/// The profile's own playlists, such as Watch Later.
struct PlaylistsView: View {
    @EnvironmentObject private var app: AppModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 40) {
                SectionTitle(text: t(.playlists))
                CardGrid(items: app.playlists, id: \.id) { PlaylistCard(playlist: $0) }
            }
            .padding(.vertical, 40)
        }
    }
}

/// The videos to continue and the watch history.
struct LibraryView: View {
    @EnvironmentObject private var app: AppModel
    @StateObject private var history = Loader<[Video]> { try await CoreRuntime.shared.invoke("history", as: [Video].self) }
    @StateObject private var continuing = Loader<[Video]> { try await CoreRuntime.shared.invoke("continueWatching", as: [Video].self) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 50) {
                if let videos = continuing.value, !videos.isEmpty {
                    SectionTitle(text: t(.continueWatching))
                    VideoGrid(videos: Array(videos.prefix(8)))
                }
                SectionTitle(text: t(.history))
                LoaderView(loader: history) { videos in
                    if videos.isEmpty {
                        MessageView(message: t(.historyEmpty))
                    } else {
                        VideoGrid(videos: videos, contextActions: { video in
                            AnyView(Button(role: .destructive) {
                                app.removeFromHistory(video.id)
                            } label: {
                                Label(t(.removeFromHistory), systemImage: "trash")
                            })
                        })
                    }
                }
            }
            .padding(.vertical, 40)
        }
        .task(id: app.historyRevision) {
            await history.reload(showLoading: history.value == nil)
            await continuing.reload(showLoading: false)
        }
    }
}

/// The active profile's subscribed channels.
struct ChannelsView: View {
    @EnvironmentObject private var app: AppModel
    @Environment(\.open) private var open

    var body: some View {
        ScrollView {
            if app.subscriptions.isEmpty {
                MessageView(message: t(.subscriptionsEmpty))
            } else {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 40, alignment: .top), count: 6), spacing: 50) {
                    ForEach(app.subscriptions) { ChannelCard(channel: $0) }
                }
                .padding(40)
            }
        }
        #if DEBUG
        // `-tab channels -channel <ID>` opens a channel, for testing without the remote.
        .task {
            if let id = UserDefaults.standard.string(forKey: "channel") { open(.channel(Channel(id: id, name: ""))) }
        }
        #endif
    }
}

struct ChannelView: View {
    let channel: Channel
    @EnvironmentObject private var app: AppModel
    @State private var page: ChannelPage?
    @State private var videos: [Video] = []
    @State private var continuation: String?
    @State private var error: String?
    @State private var loadingMore = false
    /// Whether the last page added nothing that asks for the next one, see `SearchView`.
    @State private var stalled = false
    @State private var pageError: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 50) {
                HStack(spacing: 40) {
                    Avatar(url: page?.channel.thumbnailURL ?? channel.thumbnailURL, name: page?.channel.name ?? channel.name, size: 140)
                    VStack(alignment: .leading, spacing: 8) {
                        Text(page?.channel.name ?? channel.name).font(.title2.weight(.bold))
                        if let handle = page?.channel.handle { Text(handle).foregroundStyle(.secondary) }
                    }
                    Spacer()
                    let subscribed = app.subscribedIds.contains(channel.id)
                    Button {
                        if subscribed { app.unsubscribe(channel.id) } else { app.subscribe(page?.channel ?? channel) }
                    } label: {
                        Label(subscribed ? t(.unsubscribe) : t(.subscribe), systemImage: subscribed ? "person.crop.circle.badge.minus" : "person.crop.circle.badge.plus")
                    }
                }
                .padding(.horizontal, 10)
                if let error {
                    MessageView(message: error) {
                        Button(t(.retry)) { Task { await load() } }
                    }
                } else if page == nil {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    VideoGrid(videos: videos, onReachEnd: loadMore)
                    if stalled, continuation != nil {
                        LoadMoreButton(error: pageError, action: loadMore)
                    }
                    if loadingMore { ProgressView().frame(maxWidth: .infinity) }
                }
            }
            .padding(.vertical, 40)
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            let page = try await CoreRuntime.shared.invoke("channel", ["id": channel.id], as: ChannelPage.self)
            self.page = page
            videos = page.videos.items
            continuation = page.videos.continuation
            stalled = videos.isEmpty
            pageError = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func loadMore() {
        // The token stays until its page arrives, so a failed page loads again when the end comes back into view.
        guard let token = continuation, !loadingMore else { return }
        loadingMore = true
        Task {
            defer { loadingMore = false }
            do {
                let more = try await CoreRuntime.shared.invoke("channelMore", ["continuation": token], as: Page<Video>.self)
                let known = Set(videos.map(\.id))
                let added = more.items.filter { !known.contains($0.id) }
                videos += added
                continuation = more.continuation
                stalled = added.isEmpty
                pageError = nil
            } catch {
                stalled = true
                pageError = error.localizedDescription
            }
        }
    }
}

/// A YouTube playlist, or one of the profile's own.
struct PlaylistView: View {
    let playlist: Playlist
    @EnvironmentObject private var app: AppModel
    @State private var videos: [Video] = []
    @State private var title: String?
    @State private var continuation: String?
    @State private var error: String?
    @State private var loaded = false
    @State private var loadingMore = false
    /// Whether the last page added nothing that asks for the next one, see `SearchView`.
    @State private var stalled = false
    @State private var pageError: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 40) {
                SectionTitle(text: title ?? playlist.title)
                if let error {
                    MessageView(message: error) {
                        Button(t(.retry)) { Task { await load() } }
                    }
                } else if !loaded {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    VideoGrid(videos: videos, onReachEnd: loadMore, contextActions: { video in
                        playlist.isUserPlaylist == true
                            ? AnyView(Button(role: .destructive) {
                                app.removeFromPlaylist(playlist.id, video)
                            } label: {
                                Label(t(.removeFromPlaylist), systemImage: "trash")
                            })
                            : AnyView(EmptyView())
                    })
                    if stalled, continuation != nil {
                        LoadMoreButton(error: pageError, action: loadMore)
                    }
                    if loadingMore { ProgressView().frame(maxWidth: .infinity) }
                }
            }
            .padding(.vertical, 40)
        }
        .task(id: playlist.isUserPlaylist == true ? app.libraryRevision : 0) { await load() }
    }

    private func load() async {
        error = nil
        do {
            // Reloading one of the profile's own keeps the videos that already loaded, and with them the focus.
            // That includes a page that arrived during the reload.
            var page: PlaylistPage
            var count: Int
            repeat {
                count = videos.count
                page = playlist.isUserPlaylist == true
                    ? try await CoreRuntime.shared.invoke("userPlaylist", UserPlaylistRequest(id: playlist.id, count: count), as: PlaylistPage.self)
                    : try await CoreRuntime.shared.invoke("playlist", ["id": playlist.id], as: PlaylistPage.self)
            } while videos.count > count
            title = page.playlist.title
            videos = page.videos.items
            continuation = page.videos.continuation
            pageError = nil
            // The button stays after a failed page, as the last card can already be in view and won't ask again.
            if videos.isEmpty { stalled = true }
            loaded = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func loadMore() {
        // The token stays until its page arrives, so a failed page loads again when the end comes back into view.
        guard continuation != nil, !loadingMore else { return }
        loadingMore = true
        Task {
            defer { loadingMore = false }
            let method = playlist.isUserPlaylist == true ? "userPlaylistMore" : "playlistMore"
            while let token = continuation {
                let more: Result<Page<Video>, Error>
                do {
                    more = .success(try await CoreRuntime.shared.invoke(method, ["continuation": token], as: Page<Video>.self))
                } catch {
                    more = .failure(error)
                }
                // A reload meanwhile replaced the list this page continues, so the new list's next page loads instead.
                guard continuation == token else { continue }
                switch more {
                case .success(let page):
                    videos += page.items
                    continuation = page.continuation
                    stalled = page.items.isEmpty
                    pageError = nil
                case .failure(let error):
                    stalled = true
                    pageError = error.localizedDescription
                }
                return
            }
        }
    }
}
