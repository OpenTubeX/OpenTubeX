import SwiftUI

@main
struct OpenTubeXApp: App {
    @StateObject private var app = AppModel()
    @StateObject private var strings = Strings.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(app)
                .environmentObject(strings)
                .environment(\.locale, strings.locale)
                .task { await app.start() }
                .onChange(of: scenePhase) { _, phase in app.scenePhaseChanged(phase) }
                .preferredColorScheme(.dark)
        }
    }
}

enum Tab: Hashable {
    case subscriptions, search, library, playlists, channels, settings
}

/// A screen that a list can open.
enum Route: Hashable {
    case channel(Channel)
    case playlist(Playlist)
}

struct RootView: View {
    @EnvironmentObject private var app: AppModel
    @State private var tab = Tab.subscriptions

    var body: some View {
        Group {
            switch app.state {
            case .starting:
                ProgressView()
            case .failed(let message):
                VStack(spacing: 40) {
                    Text(t(.loadingFailed)).font(.title2.weight(.bold))
                    Text(message)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Button(t(.retry)) { Task { await app.start() } }
                }
                .padding(80)
            case .ready:
                TabView(selection: $tab) {
                    Screen { FeedView() }
                        .tabItem { Label(t(.subscriptions), systemImage: "play.square.stack") }
                        .tag(Tab.subscriptions)
                    Screen { SearchView() }
                        .tabItem { Label(t(.search), systemImage: "magnifyingglass") }
                        .tag(Tab.search)
                    Screen { LibraryView() }
                        .tabItem { Label(t(.history), systemImage: "clock.arrow.circlepath") }
                        .tag(Tab.library)
                    Screen { PlaylistsView() }
                        .tabItem { Label(t(.playlists), systemImage: "list.and.film") }
                        .tag(Tab.playlists)
                    Screen { ChannelsView() }
                        .tabItem { Label(t(.channels), systemImage: "person.2") }
                        .tag(Tab.channels)
                    Screen { SettingsView() }
                        // Only its icon, so all tabs fit on the screen.
                        .tabItem { Image(systemName: "gearshape").accessibilityLabel(t(.settings)) }
                        .tag(Tab.settings)
                }
                #if DEBUG
                // Launch arguments open a screen without the remote, for testing:
                // `-tab search`, `-query <text>`, `-play <video ID>`.
                .task {
                    let defaults = UserDefaults.standard
                    switch defaults.string(forKey: "tab") {
                    case "search": tab = .search
                    case "library": tab = .library
                    case "playlists": tab = .playlists
                    case "channels": tab = .channels
                    case "settings": tab = .settings
                    default: break
                    }
                    if let id = defaults.string(forKey: "play"), !id.isEmpty { app.playing = Video(id: id, title: "") }
                }
                #endif
                .fullScreenCover(item: $app.playing) { video in
                    PlayerView(video: video)
                        // A new video, such as one from Up Next, gets a new player.
                        .id(video.id)
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let toast = app.toast {
                Text(toast)
                    .padding(.horizontal, 40)
                    .padding(.vertical, 20)
                    .background(.regularMaterial, in: Capsule())
                    .padding(.bottom, 60)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.default, value: app.toast)
    }
}

/// A tab's navigation, with the screens its lists open.
struct Screen<Content: View>: View {
    @ViewBuilder var content: Content
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            content
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .channel(let channel): ChannelView(channel: channel)
                    case .playlist(let playlist): PlaylistView(playlist: playlist)
                    }
                }
        }
        .environment(\.open, OpenRouteAction { path.append($0) })
    }
}
