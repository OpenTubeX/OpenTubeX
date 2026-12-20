import Foundation

/// An action the share extension queued for the app, which runs it once it opens.
struct QueuedShareAction: Codable, Equatable {
    let id: String
    let action: String
    let text: String
    /// The data scope of the profile the app showed, which the action runs in.
    let scope: String?
}

/// What the app tells the share extension to offer.
struct ShareMenuConfiguration: Codable, Equatable {
    /// The name of the playlist that the playlist entry saves to; empty without one.
    let playlistName: String
    let downloads: Bool
    /// The data scope of the profile the app shows, or nil for the shared data.
    /// The app starts with the default profile, so the actions remember it.
    let scope: String?
}

/// Shares the share extension's queue through the App Group. The extension
/// cannot run the app's code, so it queues what the user picked, and the app
/// runs it once it opens. Each action is its own file, so the extension and
/// the app never rewrite each other's changes.
enum ShareActionStore {
    static let actions: Set<String> = ["favorites", "playlist", "queue", "download", "open"]
    // Shared text longer than this, in UTF-8 bytes, is no link someone shared on purpose.
    static let maximumTextLength = 16 * 1024

    static var directory: URL? {
        HomeWidgetStore.groupContainer?.appendingPathComponent("ShareActions", isDirectory: true)
    }

    static var configurationFile: URL? {
        HomeWidgetStore.groupContainer?.appendingPathComponent("share-menu.json")
    }

    static func append(action: String, text: String, scope: String?, in directory: URL? = directory,
                       time: UInt64 = clock_gettime_nsec_np(CLOCK_REALTIME)) throws {
        guard actions.contains(action), !text.isEmpty, text.utf8.count <= maximumTextLength, let directory else {
            throw CocoaError(.fileWriteUnknown)
        }
        try HomeWidgetStore.createDirectoryOutsideBackups(directory)
        let id = UUID().uuidString
        let data = try JSONEncoder().encode(QueuedShareAction(id: id, action: action, text: text, scope: scope))
        // The key sorts the actions in the order they were shared. It follows the
        // last queued one, so actions shared at the same time keep their order.
        let key = max(time, (queuedKeys(in: directory).max() ?? 0) + 1)
        try data.write(to: directory.appendingPathComponent("\(String(format: "%020llu", key))-\(id).json"), options: .atomic)
    }

    private static func queuedKeys(in directory: URL) -> [UInt64] {
        let files = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
        return files.compactMap { name in name.split(separator: "-", maxSplits: 1).first.flatMap { UInt64($0) } }
    }

    static func pending(in directory: URL? = directory) -> [QueuedShareAction] {
        guard let directory,
              let files = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else { return [] }
        return files.filter { $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .compactMap { file in
                guard let data = try? Data(contentsOf: file),
                      let action = try? JSONDecoder().decode(QueuedShareAction.self, from: data),
                      actions.contains(action.action) else {
                    // Unreadable entries would otherwise stay forever.
                    try? FileManager.default.removeItem(at: file)
                    return nil
                }
                return action
            }
    }

    static func remove(id: String, in directory: URL? = directory) {
        guard let directory, UUID(uuidString: id) != nil,
              let files = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else { return }
        for file in files where file.lastPathComponent.hasSuffix("-\(id).json") {
            try? FileManager.default.removeItem(at: file)
        }
    }

    static func configuration() -> ShareMenuConfiguration? {
        guard let file = configurationFile, let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(ShareMenuConfiguration.self, from: data)
    }

    private static let stagingPrefix = ".share-menu-"

    static func save(_ configuration: ShareMenuConfiguration) throws {
        guard let file = configurationFile else { return }
        let data = try JSONEncoder().encode(configuration)
        // Marked while still empty, then written in place, which keeps the mark,
        // and renamed over the old file, so no copy of the settings is ever unmarked
        var staged = file.deletingLastPathComponent().appendingPathComponent("\(stagingPrefix)\(UUID().uuidString).json")
        guard FileManager.default.createFile(atPath: staged.path, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
        defer { try? FileManager.default.removeItem(at: staged) }
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try staged.setResourceValues(values)
        try data.write(to: staged)
        guard rename(staged.path, file.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
    }

    /// Removes staged settings that a save stopped before it could publish them.
    static func removeStagedConfigurations() {
        guard let group = configurationFile?.deletingLastPathComponent(),
              let names = try? FileManager.default.contentsOfDirectory(atPath: group.path) else { return }
        for name in names where name.hasPrefix(stagingPrefix) {
            try? FileManager.default.removeItem(at: group.appendingPathComponent(name))
        }
    }
}
