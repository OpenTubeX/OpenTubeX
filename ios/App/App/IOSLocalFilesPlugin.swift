import Capacitor
import UniformTypeIdentifiers

/// The media files of this device that the user opened, by the random IDs that the renderer
/// names them with. Only those opened outside incognito tabs, with the history on, are saved.
/// See src/main/localFileRegistry.js for the desktop.
final class LocalFileRegistry {
    /// Enough for the recent files and some opened folders
    private static let maxSavedFiles = 1000

    private struct Entry {
        let id: String
        /// Gives access to the file, or to the picked folder that holds it
        let bookmark: Data
        /// Where in the picked folder the file is, nil for a file of its own
        let path: String?
        /// The copy that iOS made of a file whose app doesn't let others open it, such as an email
        let copy: String?
    }

    private struct Saved: Codable {
        struct File: Codable {
            let id: String
            let bookmark: Int
            var path: String?
            var copy: String?
        }
        /// Files of a folder share its bookmark
        let bookmarks: [Data]
        let files: [File]
    }

    private struct Place: Hashable {
        let bookmark: Data
        let path: String?
    }

    private let file: URL
    private var ids: [Place: String] = [:]
    private var entries: [String: Entry] = [:]
    /// The latest last
    private var saved: [String] = []

    init(file: URL) {
        self.file = file
        guard let data = try? Data(contentsOf: file), let content = try? JSONDecoder().decode(Saved.self, from: data) else { return }
        for item in content.files where content.bookmarks.indices.contains(item.bookmark) {
            entries[item.id] = Entry(id: item.id, bookmark: content.bookmarks[item.bookmark], path: item.path, copy: item.copy)
            ids[Place(bookmark: content.bookmarks[item.bookmark], path: item.path)] = item.id
            saved.append(item.id)
        }
    }

    /// Where iOS puts copies of files that other apps share, by name.
    static let inbox = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Inbox", isDirectory: true)

    func add(bookmark: Data, path: String? = nil, copy: String? = nil) -> String {
        let place = Place(bookmark: bookmark, path: path)
        if let known = ids[place] { return known }
        let id = UUID().uuidString.lowercased()
        ids[place] = id
        entries[id] = Entry(id: id, bookmark: bookmark, path: path, copy: copy)
        return id
    }

    /// The file, and what gives access to it.
    func locate(_ id: String) -> (file: URL, access: URL)? {
        guard let entry = entries[id] else { return nil }
        // The app's own folder moves with updates, and its files need no permission.
        if let copy = entry.copy {
            let url = Self.inbox.appendingPathComponent(copy)
            return (url, url)
        }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: entry.bookmark, options: [], bookmarkDataIsStale: &stale) else { return nil }
        return (entry.path.map { url.appendingPathComponent($0) } ?? url, url)
    }

    /// - Parameter kept: other files that must not make room for them, such as queued ones
    func remember(_ ids: [String], kept: [String] = []) throws {
        let known = ids.filter { entries[$0] != nil }
        let needed = Set(known + kept)
        saved = saved.filter { !known.contains($0) } + known
        var surplus = saved.count - Self.maxSavedFiles
        saved.removeAll { id in
            guard surplus > 0, !needed.contains(id) else { return false }
            surplus -= 1
            return true
        }
        try save()
    }

    /// Forgets the other files and deletes their copies, so `ids` has to name those that are open.
    func keepOnly(_ ids: [String]) throws {
        let kept = Set(ids)
        for id in saved where !kept.contains(id) { removeCopy(id) }
        saved.removeAll { !kept.contains($0) }
        try save()
    }

    /// Deletes the copies of files that the app has no use for, except for new ones, which may just be opening.
    func removeUnusedCopies() {
        let used = Set(saved.compactMap { entries[$0]?.copy })
        let copies = (try? FileManager.default.contentsOfDirectory(at: Self.inbox, includingPropertiesForKeys: [.addedToDirectoryDateKey])) ?? []
        for copy in copies where !used.contains(copy.lastPathComponent) {
            let added = (try? copy.resourceValues(forKeys: [.addedToDirectoryDateKey]))?.addedToDirectoryDate ?? .distantPast
            if added.timeIntervalSinceNow < -3600 { try? FileManager.default.removeItem(at: copy) }
        }
    }

    private func removeCopy(_ id: String) {
        guard let copy = entries[id]?.copy else { return }
        try? FileManager.default.removeItem(at: Self.inbox.appendingPathComponent(copy))
    }

    private func save() throws {
        var bookmarks: [Data] = []
        var indices: [Data: Int] = [:]
        let files = saved.compactMap { entries[$0] }.map { entry -> Saved.File in
            let index = indices[entry.bookmark] ?? bookmarks.count
            if index == bookmarks.count { bookmarks.append(entry.bookmark) }
            indices[entry.bookmark] = index
            return Saved.File(id: entry.id, bookmark: index, path: entry.path, copy: entry.copy)
        }
        try JSONEncoder().encode(Saved(bookmarks: bookmarks, files: files)).write(to: file, options: .atomic)
    }
}

/// Opens media files of this device, see `LocalFileRegistry`. Android has the same plugin.
@objc(IOSLocalFilesPlugin)
public final class IOSLocalFilesPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    public let identifier = "IOSLocalFilesPlugin"
    public let jsName = "LocalFiles"
    public let pluginMethods: [CAPPluginMethod] = ["canChoose", "choose", "open", "release", "remember", "keepOnly"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }

    /// A folder such as a whole drive opens the first of its files only
    private static let maxFolderFiles = 1000
    /// Files that another app opened before the page exists
    private static var waiting: [URL] = []
    private static weak var shown: IOSLocalFilesPlugin?

    /// Used on `work` only, as files of a cloud can take a while
    private var registry: LocalFileRegistry!
    private let work = DispatchQueue(label: "LocalFiles", qos: .userInitiated)
    private var picking: CAPPluginCall?
    /// The files that a page plays, by the ID in their address. On the main queue.
    private var playing: [String: URL] = [:]

    override public func load() {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        work.async {
            self.registry = LocalFileRegistry(file: folder.appendingPathComponent("local-files.json"))
            self.registry.removeUnusedCopies()
        }
        Self.shown = self
        let urls = Self.waiting
        Self.waiting = []
        opened(urls)
    }

    /// Takes the files that another app opens in this one.
    static func open(_ urls: [URL]) {
        let files = urls.filter(\.isFileURL)
        if let shown = shown { shown.opened(files) } else { waiting += files }
    }

    private func opened(_ urls: [URL]) {
        guard !urls.isEmpty else { return }
        work.async {
            let files = urls.compactMap(self.add)
            DispatchQueue.main.async { self.notifyListeners("opened", data: ["files": files], retainUntilConsumed: true) }
        }
    }

    /// What the page gets of a file, or nil when the app can't read it.
    private func add(_ url: URL) -> [String: Any]? {
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        guard var details = Self.describe(url), let bookmark = try? url.bookmarkData(options: .minimalBookmark) else { return nil }
        let isCopy = url.deletingLastPathComponent().resolvingSymlinksInPath() == LocalFileRegistry.inbox.resolvingSymlinksInPath()
        details["id"] = registry.add(bookmark: bookmark, copy: isCopy ? url.lastPathComponent : nil)
        return details
    }

    /// The media files of a picked folder.
    private func addFolder(_ folder: URL, extensions: Set<String>) -> [[String: Any]] {
        let accessed = folder.startAccessingSecurityScopedResource()
        defer { if accessed { folder.stopAccessingSecurityScopedResource() } }
        guard let bookmark = try? folder.bookmarkData(options: .minimalBookmark),
              let content = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey],
                                                           options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { return [] }
        let depth = folder.pathComponents.count
        var files: [[String: Any]] = []
        for case let url as URL in content where Self.isMedia(url, extensions: extensions) {
            guard (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true, var details = Self.describe(url) else { continue }
            let path = url.pathComponents.dropFirst(depth)
            details["id"] = registry.add(bookmark: bookmark, path: path.joined(separator: "/"))
            details["folder"] = "/" + path.dropLast().joined(separator: "/")
            files.append(details)
            if files.count == Self.maxFolderFiles { break }
        }
        return files
    }

    private static func isMedia(_ url: URL, extensions: Set<String>) -> Bool {
        extensions.contains(url.pathExtension.lowercased()) || UTType(filenameExtension: url.pathExtension)?.conforms(to: .audiovisualContent) == true
    }

    private static func describe(_ url: URL) -> [String: Any]? {
        guard FileManager.default.isReadableFile(atPath: url.path) else { return nil }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        return ["name": url.lastPathComponent, "size": size, "type": UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? NSNull()]
    }

    @objc func canChoose(_ call: CAPPluginCall) { call.resolve(["value": true]) }

    @objc func choose(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.picking == nil, let controller = self.bridge?.viewController, controller.presentedViewController == nil else {
                call.reject("Another dialog is already open")
                return
            }
            // iOS has no type of its own for some of the files
            let types = [UTType.audiovisualContent] + Self.extensions(call).compactMap { UTType(filenameExtension: $0) }
            let isFolder = call.getBool("folder") == true
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: isFolder ? [.folder] : types)
            picker.delegate = self
            picker.presentationController?.delegate = self
            picker.allowsMultipleSelection = !isFolder && call.getBool("multiple") != false
            self.picking = call
            controller.present(picker, animated: true)
        }
    }

    private static func extensions(_ call: CAPPluginCall) -> Set<String> {
        Set(call.getArray("extensions", String.self) ?? [])
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = picking else { return }
        picking = nil
        work.async {
            let extensions = Self.extensions(call)
            let files = call.getBool("folder") == true
                ? urls.flatMap { self.addFolder($0, extensions: extensions) }
                : urls.filter { Self.isMedia($0, extensions: extensions) }.compactMap(self.add)
            call.resolve(["files": files])
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cancel() }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { cancel() }

    private func cancel() {
        picking?.resolve([:])
        picking = nil
    }

    /// Opens a file for the page that plays it, until `release`.
    @objc func open(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        work.async {
            guard let (file, access) = self.registry.locate(id) else { call.resolve([:]); return }
            let accessed = access.startAccessingSecurityScopedResource()
            // Waits until a file that is only in the cloud is on the device
            var details: [String: Any]?
            var place = file
            NSFileCoordinator().coordinate(readingItemAt: file, options: .withoutChanges, error: nil) {
                // Another app can have moved it meanwhile
                place = $0
                details = Self.describe($0)
            }
            guard var result = details else {
                if accessed { access.stopAccessingSecurityScopedResource() }
                call.resolve([:])
                return
            }
            DispatchQueue.main.async {
                let served = IOSNetwork.shared.prepareFile(place)
                if accessed { self.playing[served.id] = access }
                result["id"] = id
                result["uri"] = served.url
                result["token"] = served.id
                call.resolve(["file": result])
            }
        }
    }

    @objc func release(_ call: CAPPluginCall) {
        let token = call.getString("token") ?? ""
        DispatchQueue.main.async {
            IOSNetwork.shared.releaseFile(token)
            self.playing.removeValue(forKey: token)?.stopAccessingSecurityScopedResource()
            call.resolve()
        }
    }

    @objc func remember(_ call: CAPPluginCall) {
        let kept = call.getArray("kept", String.self) ?? []
        change(call) { try self.registry.remember($0, kept: kept) }
    }

    @objc func keepOnly(_ call: CAPPluginCall) { change(call) { try self.registry.keepOnly($0) } }

    private func change(_ call: CAPPluginCall, _ change: @escaping ([String]) throws -> Void) {
        let ids = call.getArray("ids", String.self) ?? []
        work.async {
            do {
                try change(ids)
                call.resolve()
            } catch {
                call.reject("The files could not be saved")
            }
        }
    }
}
