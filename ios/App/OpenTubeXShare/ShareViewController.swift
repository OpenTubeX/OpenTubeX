import SwiftUI
import UIKit
import UniformTypeIdentifiers

extension View {
    /// Shows the strings in the language chosen in the app's settings, which
    /// can differ from the system's.
    @ViewBuilder func appLocale() -> some View {
        if let locale = HomeWidgetStore.appLocale {
            environment(\.locale, locale)
                .environment(\.layoutDirection, locale.language.characterDirection == .rightToLeft ? .rightToLeft : .leftToRight)
        } else {
            self
        }
    }
}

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
        model.openApp = { [weak self] done in
            guard let self, let url = URL(string: "\(urlScheme)://share") else { return done(false) }
            self.open(url, done: done)
        }
        let host = UIHostingController(rootView: ShareView(model: model).appLocale())
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        Task { await model.load(extensionContext?.inputItems as? [NSExtensionItem] ?? []) }
    }

    /// Extensions have no API to open their app, but the application object
    /// in the responder chain still opens URLs.
    private func open(_ url: URL, done: @escaping @MainActor (Bool) -> Void) {
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if let application = current as? UIApplication, application.responds(to: selector) {
                typealias Open = @convention(c) (NSObject, Selector, NSURL, NSDictionary, (@convention(block) (Bool) -> Void)?) -> Void
                let open = unsafeBitCast(application.method(for: selector), to: Open.self)
                let completion: @convention(block) (Bool) -> Void = { opened in Task { @MainActor in done(opened) } }
                open(application, selector, url as NSURL, NSDictionary(), completion)
                return
            }
            responder = current.next
        }
        done(false)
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
        /// The system's description of why it could not queue the action.
        case failed(String)
        /// Switching to the app, which runs the action.
        case opening
    }

    @Published var state = State.loading
    /// Whether the action is queued, which leaves nothing to cancel.
    var isQueued: Bool {
        switch state {
        case .queued, .opening: return true
        default: return false
        }
    }
    let configuration = ShareActionStore.configuration()
    var complete: () -> Void = {}
    var cancel: () -> Void = {}
    /// Opens the app, and reports whether it did.
    var openApp: (@escaping @MainActor (Bool) -> Void) -> Void = { $0(false) }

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
        // Apps can share the title and the link as separate texts.
        var texts: [String] = []
        for provider in attachments where provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String, !text.isEmpty {
                texts.append(text)
            }
        }
        if !texts.isEmpty { return texts.joined(separator: "\n") }
        return items.compactMap { $0.attributedContentText?.string }.filter { !$0.isEmpty }.joined(separator: "\n")
    }

    func run(_ action: String, label: LocalizedStringKey) {
        guard case .ready(let text) = state else { return }
        do {
            try ShareActionStore.append(action: action, text: Self.queuedText(text), scope: configuration?.scope)
        } catch {
            state = .failed(error.localizedDescription)
            return
        }
        guard action == "open" || action == "download" else { return confirm(label) }
        // Ignores further taps, which would queue the action again.
        state = .opening
        openApp { [weak self] opened in
            // The app runs it once the user opens it.
            if opened { self?.complete() } else { self?.confirm(label) }
        }
    }

    private func confirm(_ label: LocalizedStringKey) {
        state = .queued(label)
        Task {
            try? await Task.sleep(for: .seconds(1.5))
            complete()
        }
    }

    /// The shared text, or only its link when the text is too long to queue.
    private static func queuedText(_ text: String) -> String {
        guard text.utf8.count > ShareActionStore.maximumTextLength else { return text }
        let link = (try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue))?
            .firstMatch(in: text, range: NSRange(text.startIndex..., in: text))?.url?.absoluteString
        return link ?? text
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
        case .loading, .opening:
            ProgressView()
        case .noLink:
            ContentUnavailableView("This share does not contain a link.", systemImage: "link")
        case .failed(let message):
            ContentUnavailableView(message, systemImage: "exclamationmark.triangle")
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
                        Button { model.run("download", label: "Download") } label: { Label("Download", systemImage: "arrow.down.circle") }
                    }
                }
                Section {
                    Button { model.run("open", label: "Open in OpenTubeX") } label: { Label("Open in OpenTubeX", systemImage: "arrow.up.forward.app") }
                }
            }
        }
    }
}
