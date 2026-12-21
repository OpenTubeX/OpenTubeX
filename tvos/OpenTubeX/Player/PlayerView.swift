import AVKit
import SwiftUI

/// Loads a video from the core, plays it and keeps its place in the watch history.
@MainActor
final class PlaybackModel: ObservableObject {
    enum State {
        case loading
        case ready(AVPlayer)
        case failed(String)
    }

    @Published private(set) var state: State = .loading
    @Published private(set) var playback: Playback?
    private(set) var video: Video
    private var player: AVPlayer?
    private var captions: CaptionedHLS?
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var lastSaved: Double = -1
    /// Set when the player closes, which can happen while the video still loads.
    private var stopped = false
    var onEnded: ((Playback) -> Void)?

    init(video: Video) {
        self.video = video
    }

    func load() async {
        guard case .loading = state, player == nil else { return }
        do {
            let playback = try await CoreRuntime.shared.invoke("playback", ["id": video.id], as: Playback.self)
            guard !stopped else { return }
            self.playback = playback
            video = playback.video
            let item: AVPlayerItem
            if let manifest = playback.hlsUrl.flatMap(URL.init(string:)) {
                if playback.captions.isEmpty {
                    item = AVPlayerItem(url: manifest)
                } else {
                    // Captions come as WebVTT beside YouTube's manifest, which this adds them to.
                    let captions = CaptionedHLS(manifest: manifest, captions: playback.captions, duration: video.lengthSeconds ?? 0)
                    self.captions = captions
                    item = AVPlayerItem(asset: captions.asset)
                }
            } else if let muxed = playback.muxedUrl.flatMap(URL.init(string:)) {
                item = AVPlayerItem(url: muxed)
            } else {
                throw CoreRuntime.CoreError(message: "This video is unavailable", code: nil)
            }
            item.externalMetadata = metadata(playback)
            let player = AVPlayer(playerItem: item)
            self.player = player
            if let resume = playback.resumeSeconds, resume > 5, !video.isLive {
                await player.seek(to: CMTime(seconds: resume, preferredTimescale: 600))
            }
            #if DEBUG
            await applyDebugArguments(player, item)
            #endif
            // A player closed during the seek must not start in the background.
            guard !stopped else {
                player.pause()
                return
            }
            observe(player)
            state = .ready(player)
            player.play()
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    #if DEBUG
    /// `-startAt <seconds>` and `-subtitles <language>`, for testing without the remote.
    private func applyDebugArguments(_ player: AVPlayer, _ item: AVPlayerItem) async {
        let defaults = UserDefaults.standard
        let startAt = defaults.double(forKey: "startAt")
        if startAt > 0 { await player.seek(to: CMTime(seconds: startAt, preferredTimescale: 600)) }
        if let language = defaults.string(forKey: "subtitles"),
           let group = try? await item.asset.loadMediaSelectionGroup(for: .legible),
           let option = group.options.first(where: { $0.extendedLanguageTag == language }) {
            item.select(option, in: group)
        }
    }
    #endif

    func stop() {
        stopped = true
        save(finished: false, periodic: false)
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        timeObserver = nil
        endObserver = nil
        player?.pause()
    }

    private func observe(_ player: AVPlayer) {
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 10, preferredTimescale: 1), queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.save(finished: false, periodic: true) }
        }
        endObserver = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification,
                                                             object: player.currentItem, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.save(finished: true, periodic: false)
                if let playback = self.playback { self.onEnded?(playback) }
            }
        }
    }

    /// `periodic` saves happen while the video plays, which sync less often.
    /// Stopping saves even an unchanged position, so the last save syncs on the usual schedule.
    private func save(finished: Bool, periodic: Bool) {
        guard let player, !video.isLive else { return }
        let position = finished ? (video.lengthSeconds ?? player.currentTime().seconds) : player.currentTime().seconds
        guard position.isFinite, position > 0, !periodic || abs(position - lastSaved) >= 1 else { return }
        lastSaved = position
        struct Input: Encodable { let video: Video; let seconds: Double; let watched: Bool; let periodic: Bool }
        let input = Input(video: video, seconds: position, watched: finished, periodic: periodic)
        Task { _ = try? await CoreRuntime.shared.invoke("saveProgress", input) }
    }

    private func metadata(_ playback: Playback) -> [AVMetadataItem] {
        func item(_ identifier: AVMetadataIdentifier, _ value: String) -> AVMetadataItem {
            let item = AVMutableMetadataItem()
            item.identifier = identifier
            item.value = value as NSString
            item.extendedLanguageTag = "und"
            return item.copy() as! AVMetadataItem
        }
        var items = [item(.commonIdentifierTitle, playback.video.title)]
        if let author = playback.video.author { items.append(item(.iTunesMetadataTrackSubTitle, author)) }
        if let description = playback.description, !description.isEmpty { items.append(item(.commonIdentifierDescription, description)) }
        return items
    }
}

struct PlayerView: View {
    let video: Video
    @EnvironmentObject private var app: AppModel
    @StateObject private var model: PlaybackModel
    @Environment(\.dismiss) private var dismiss

    init(video: Video) {
        self.video = video
        _model = StateObject(wrappedValue: PlaybackModel(video: video))
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            switch model.state {
            case .loading:
                ProgressView()
            case .failed(let message):
                MessageView(message: message) {
                    Button(t(.close)) { dismiss() }
                }
            case .ready(let player):
                PlayerController(player: player, info: model.playback.map { playback in
                    AnyView(VideoInfoPanel(playback: playback)
                        .environmentObject(app)
                        .environmentObject(Strings.shared))
                })
                .ignoresSafeArea()
            }
        }
        .task {
            model.onEnded = { playback in
                // Like the watch page's Play next video setting.
                if playback.playNext, let next = playback.related.first { app.playing = next } else { dismiss() }
            }
            await model.load()
        }
        .onDisappear { model.stop() }
    }
}

/// The system player, with the video's description and Up Next in its info panel.
struct PlayerController: UIViewControllerRepresentable {
    let player: AVPlayer
    let info: AnyView?

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = player
        if let info {
            let panel = UIHostingController(rootView: info)
            panel.title = t(.upNext)
            panel.preferredContentSize = CGSize(width: 0, height: 420)
            controller.customInfoViewControllers = [panel]
        }
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {}
}

/// The description, the channel and the related videos, in the player's info panel.
struct VideoInfoPanel: View {
    let playback: Playback
    @EnvironmentObject private var app: AppModel

    var body: some View {
        HStack(alignment: .top, spacing: 40) {
            VStack(alignment: .leading, spacing: 16) {
                Text(playback.video.author ?? "").font(.headline)
                if let authorId = playback.video.authorId {
                    let subscribed = app.subscribedIds.contains(authorId)
                    Button(subscribed ? t(.unsubscribe) : t(.subscribe)) {
                        if subscribed {
                            app.unsubscribe(authorId)
                        } else {
                            app.subscribe(Channel(id: authorId, name: playback.video.author ?? ""))
                        }
                    }
                }
            }
            .frame(width: 360, alignment: .leading)
            ScrollView(.horizontal) {
                LazyHStack(spacing: 40) {
                    ForEach(playback.related) { video in
                        Button {
                            app.playing = video
                        } label: {
                            VStack(alignment: .leading, spacing: 8) {
                                Thumbnail(url: video.thumbnailURL, fallback: video.fallbackThumbnailURL)
                                    .frame(width: 400)
                                Text(video.title)
                                    .font(.caption)
                                    .lineLimit(2, reservesSpace: true)
                                    .frame(width: 380, alignment: .leading)
                                    .padding(.horizontal, 10)
                                    .padding(.bottom, 10)
                            }
                        }
                        .buttonStyle(.card)
                    }
                }
                .padding(.vertical, 30)
            }
        }
        .padding(.horizontal, 60)
    }
}
