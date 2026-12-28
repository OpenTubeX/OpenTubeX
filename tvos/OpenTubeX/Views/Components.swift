import SwiftUI

/// Loads a list from the core, with a loading and an error state.
@MainActor
final class Loader<Value>: ObservableObject {
    enum State {
        case loading
        case loaded(Value)
        case failed(String)
    }

    @Published var state: State = .loading
    private let load: () async throws -> Value

    init(_ load: @escaping () async throws -> Value) {
        self.load = load
    }

    var value: Value? {
        if case .loaded(let value) = state { return value }
        return nil
    }

    func reload(showLoading: Bool = true) async {
        if showLoading || value == nil { state = .loading }
        do {
            state = .loaded(try await load())
        } catch is CancellationError {
        } catch {
            state = .failed(error.localizedDescription)
        }
    }
}

/// Shows a loader's state, and its value once loaded.
struct LoaderView<Value, Content: View>: View {
    @ObservedObject var loader: Loader<Value>
    @ViewBuilder var content: (Value) -> Content

    var body: some View {
        switch loader.state {
        case .loading:
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed(let message):
            MessageView(message: message) {
                Button(t(.retry)) { Task { await loader.reload() } }
            }
        case .loaded(let value):
            content(value)
        }
    }
}

struct MessageView<Actions: View>: View {
    let message: String
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(spacing: 40) {
            Text(message)
                .font(.title3)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            actions
        }
        .padding(80)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

extension MessageView where Actions == EmptyView {
    init(message: String) {
        self.init(message: message) { EmptyView() }
    }
}

/// Loads the next page where no card at the end of a list does, with the error if that failed.
struct LoadMoreButton: View {
    let error: String?
    let action: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            if let error { Text(error).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            Button(t(.loadMore), action: action)
        }
        .frame(maxWidth: .infinity)
    }
}

/// A grid of cards that asks for more as its end comes into view.
struct CardGrid<Item, Card: View>: View {
    let items: [Item]
    let id: KeyPath<Item, String>
    var onReachEnd: (() -> Void)?
    @ViewBuilder var card: (Item) -> Card

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 48, alignment: .top), count: 4), alignment: .leading, spacing: 60) {
            ForEach(items, id: id) { item in
                card(item)
                    .onAppear {
                        if item[keyPath: id] == items.last?[keyPath: id] { onReachEnd?() }
                    }
            }
        }
        .padding(.horizontal, 10)
    }
}

/// A grid of videos.
struct VideoGrid: View {
    let videos: [Video]
    var onReachEnd: (() -> Void)?
    var contextActions: ((Video) -> AnyView)?

    /// The videos with an ID per card, as a YouTube playlist can list a video more than once.
    private var cards: [(id: String, video: Video)] {
        var copies: [String: Int] = [:]
        return videos.map { video in
            let copy = copies[video.id, default: 0]
            copies[video.id] = copy + 1
            return ("\(video.id)#\(copy)", video)
        }
    }

    var body: some View {
        CardGrid(items: cards, id: \.id, onReachEnd: onReachEnd) { card in
            VideoCard(video: card.video, extraActions: contextActions?(card.video))
        }
    }
}

/// A grid of search results, which mix videos, channels and playlists.
struct ItemGrid: View {
    let items: [ListItem]
    var onReachEnd: (() -> Void)?

    var body: some View {
        CardGrid(items: items, id: \.id, onReachEnd: onReachEnd) { item in
            switch item {
            case .video(let video): VideoCard(video: video)
            case .channel(let channel): ChannelCard(channel: channel)
            case .playlist(let playlist): PlaylistCard(playlist: playlist)
            }
        }
    }
}

struct VideoCard: View {
    let video: Video
    var extraActions: AnyView?
    @EnvironmentObject private var app: AppModel
    @Environment(\.open) private var open

    var body: some View {
        Button {
            app.playing = video
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                Thumbnail(url: video.thumbnailURL, fallback: video.fallbackThumbnailURL, progress: video.progress) {
                    if video.isLive {
                        Badge(text: t(.live).uppercased(), color: .red)
                    } else if let length = video.lengthSeconds, length > 0 {
                        Badge(text: formatDuration(length), color: .black.opacity(0.8))
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(video.title)
                        .font(.callout.weight(.semibold))
                        .lineLimit(2, reservesSpace: true)
                    Text(video.author ?? " ")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Text(details.isEmpty ? " " : details)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .padding(16)
            }
        }
        .buttonStyle(.card)
        .contextMenu {
            if let authorId = video.authorId {
                Button {
                    open(.channel(Channel(id: authorId, name: video.author ?? "")))
                } label: {
                    Label(video.author ?? t(.channels), systemImage: "person.crop.square")
                }
            }
            ForEach(app.playlists.filter { $0.isUserPlaylist == true }) { playlist in
                Button {
                    app.addToPlaylist(playlist.id, video)
                } label: {
                    Label("\(t(.addToPlaylist)): \(playlist.title)", systemImage: playlist.id == "watchLater" ? "clock" : "text.badge.plus")
                }
            }
            extraActions
        }
    }

    /// The views and the upload time.
    private var details: String {
        var parts: [String] = []
        if let views = video.viewCountText { parts.append(views) }
        if let published = video.publishedText { parts.append(published) }
        return parts.joined(separator: " • ")
    }
}

extension Video {
    /// Not every video has the largest thumbnail; every one has this.
    var fallbackThumbnailURL: URL? { URL(string: "https://i.ytimg.com/vi/\(id)/hqdefault.jpg") }
}

func formatDuration(_ seconds: Double) -> String {
    let total = Int(seconds.rounded(.down))
    let hours = total / 3600
    let minutes = total / 60 % 60
    let rest = total % 60
    return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
}

struct Badge: View {
    let text: String
    let color: Color

    var body: some View {
        Text(text)
            .font(.caption2.weight(.bold).monospacedDigit())
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(color, in: RoundedRectangle(cornerRadius: 6))
            .foregroundStyle(.white)
            .padding(12)
    }
}

/// A 16:9 image with an overlay in its corner and the watch progress at its bottom.
struct Thumbnail<Overlay: View>: View {
    let url: URL?
    var fallback: URL?
    var progress: Double?
    @ViewBuilder var overlay: Overlay
    @State private var failed = false

    var body: some View {
        Color.gray.opacity(0.2)
            .aspectRatio(16 / 9, contentMode: .fit)
            .overlay {
                if url == nil {
                    Image(systemName: "play.rectangle.on.rectangle")
                        .font(.system(size: 60))
                        .foregroundStyle(.secondary)
                }
            }
            .overlay {
                AsyncImage(url: failed ? fallback : url) { phase in
                    switch phase {
                    case .success(let image):
                        image.resizable().scaledToFill()
                    case .failure:
                        Color.clear.onAppear { if fallback != nil { failed = true } }
                    default:
                        Color.clear
                    }
                }
            }
            .clipped()
            .overlay(alignment: .bottomTrailing) { overlay }
            .overlay(alignment: .bottom) {
                if let progress {
                    GeometryReader { geometry in
                        Rectangle()
                            .fill(.red)
                            .frame(width: geometry.size.width * progress, height: 6)
                            .frame(maxHeight: .infinity, alignment: .bottom)
                    }
                }
            }
    }
}

extension Thumbnail where Overlay == EmptyView {
    init(url: URL?, fallback: URL? = nil, progress: Double? = nil) {
        self.init(url: url, fallback: fallback, progress: progress) { EmptyView() }
    }
}

struct ChannelCard: View {
    let channel: Channel

    var body: some View {
        NavigationLink(value: Route.channel(channel)) {
            VStack(spacing: 20) {
                Avatar(url: channel.thumbnailURL, name: channel.name, size: 180)
                Text(channel.name)
                    .font(.callout.weight(.semibold))
                    .lineLimit(2, reservesSpace: true)
                    .multilineTextAlignment(.center)
            }
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.card)
    }
}

struct PlaylistCard: View {
    let playlist: Playlist

    var body: some View {
        NavigationLink(value: Route.playlist(playlist)) {
            VStack(alignment: .leading, spacing: 0) {
                Thumbnail(url: playlist.thumbnailURL) {
                    if let count = playlist.videoCount {
                        Badge(text: "\(count) \(t(.videos))", color: .black.opacity(0.8))
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(playlist.title)
                        .font(.callout.weight(.semibold))
                        .lineLimit(2, reservesSpace: true)
                    Text(playlist.author ?? t(.playlist))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .padding(16)
            }
        }
        .buttonStyle(.card)
    }
}

struct Avatar: View {
    let url: URL?
    let name: String
    let size: CGFloat

    var body: some View {
        AsyncImage(url: url) { phase in
            if case .success(let image) = phase {
                image.resizable().scaledToFill()
            } else {
                Text(name.prefix(1).uppercased())
                    .font(.system(size: size * 0.4, weight: .semibold))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.gray.opacity(0.3))
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
    }
}

/// A section heading above a grid.
struct SectionTitle: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.title3.weight(.semibold))
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Opens a screen in the current tab, such as a video's channel from its context menu.
struct OpenRouteAction {
    var action: (Route) -> Void
    func callAsFunction(_ route: Route) { action(route) }
}

extension EnvironmentValues {
    @Entry var open = OpenRouteAction { _ in }
}
