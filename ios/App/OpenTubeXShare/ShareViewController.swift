import SwiftUI
import UIKit
import UniformTypeIdentifiers

private let urlScheme = Bundle.main.object(forInfoDictionaryKey: "OpenTubeXURLScheme") as? String ?? "opentubex"

/// The "OpenTubeX" entry of the share sheet. It queues what the user picked
/// for the app, which runs it once it opens, as an extension cannot run the
/// app's code. Opening and downloading switch to the app right away.
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        model.complete = { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }
        model.cancel = { [weak self] in
            self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
        }
        model.openApp = { [weak self] in
            guard let url = URL(string: "\(urlScheme)://share") else { return }
            self?.open(url)
        }
        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        Task { await model.load(extensionContext?.inputItems as? [NSExtensionItem] ?? []) }
    }

    /// Extensions have no API to open their app, but the application object
    /// in the responder chain still opens URLs.
    private func open(_ url: URL) {
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if let application = current as? UIApplication, application.responds(to: selector) {
                typealias Open = @convention(c) (NSObject, Selector, NSURL, NSDictionary, (@convention(block) (Bool) -> Void)?) -> Void
                let open = unsafeBitCast(application.method(for: selector), to: Open.self)
                open(application, selector, url as NSURL, NSDictionary(), nil)
                return
            }
            responder = current.next
        }
    }
}

@MainActor
final class ShareModel: ObservableObject {
    enum State: Equatable {
        case loading
        case noLink
        case ready(text: String)
        /// Shows the entry the user picked.
        case queued(LocalizedStringKey)
    }

    @Published var state = State.loading
    var isQueued: Bool {
        if case .queued = state { return true }
        return false
    }
    let configuration = ShareActionStore.configuration()
    var complete: () -> Void = {}
    var cancel: () -> Void = {}
    var openApp: () -> Void = {}

    func load(_ items: [NSExtensionItem]) async {
        let text = await Self.sharedText(items)
        let range = NSRange(text.startIndex..., in: text)
        let hasLink = (try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue))?
            .firstMatch(in: text, range: range) != nil
        state = hasLink ? .ready(text: text) : .noLink
    }

    /// The shared URL, or the text that may contain one, such as a title and its link.
    private static func sharedText(_ items: [NSExtensionItem]) async -> String {
        let attachments = items.flatMap { $0.attachments ?? [] }
        for provider in attachments where provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, !url.isFileURL {
                return url.absoluteString
            }
        }
        for provider in attachments where provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String, !text.isEmpty {
                return text
            }
        }
        return items.compactMap { $0.attributedContentText?.string }.first { !$0.isEmpty } ?? ""
    }

    func run(_ action: String, label: LocalizedStringKey = "") {
        guard case .ready(let text) = state else { return }
        do {
            try ShareActionStore.append(action: action, text: String(text.prefix(ShareActionStore.maximumTextLength)),
                                        scope: configuration?.scope)
        } catch {
            state = .noLink
            return
        }
        if action == "open" || action == "download" {
            openApp()
            complete()
            return
        }
        state = .queued(label)
        Task {
            try? await Task.sleep(for: .seconds(1.5))
            complete()
        }
    }
}

struct ShareView: View {
    @ObservedObject var model: ShareModel

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("OpenTubeX")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    if !model.isQueued {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Cancel", action: model.cancel)
                        }
                    }
                }
        }
    }

    /// The chosen playlist's name, as the app last reported it. Without playlists
    /// besides Favorites, there is none.
    private var playlistLabel: LocalizedStringKey? {
        guard let name = model.configuration?.playlistName else { return "Save to playlist" }
        return name.isEmpty ? nil : "Save to \(name)"
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case .noLink:
            ContentUnavailableView("This share does not contain a link.", systemImage: "link")
        case .queued(let label):
            ContentUnavailableView {
                Label(label, systemImage: "checkmark.circle.fill")
                    .foregroundStyle(.tint)
            } description: {
                Text("OpenTubeX finishes this the next time you open it.")
            }
        case .ready(let text):
            List {
                Section {
                    Text(text)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                        .textSelection(.enabled)
                }
                Section {
                    Button { model.run("favorites", label: "Save to Favorites") } label: { Label("Save to Favorites", systemImage: "heart") }
                    if let label = playlistLabel {
                        Button { model.run("playlist", label: label) } label: { Label(label, systemImage: "bookmark") }
                    }
                    Button { model.run("queue", label: "Add to queue") } label: { Label("Add to queue", systemImage: "text.badge.plus") }
                    if model.configuration?.downloads ?? true {
                        Button { model.run("download") } label: { Label("Download", systemImage: "arrow.down.circle") }
                    }
                }
                Section {
                    Button { model.run("open") } label: { Label("Open in OpenTubeX", systemImage: "arrow.up.forward.app") }
                }
            }
        }
    }
}
