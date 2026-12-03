import Foundation

/// An action the share extension queued for the app, which runs it once it opens.
struct QueuedShareAction: Codable, Equatable {
    let id: String
    let action: String
    let text: String
}

/// What the app tells the share extension to offer.
struct ShareMenuConfiguration: Codable, Equatable {
    /// The name of the playlist that the playlist entry saves to; empty without one.
    let playlistName: String
    let downloads: Bool
}

/// Shares the share extension's queue through the App Group. The extension
/// cannot run the app's code, so it queues what the user picked, and the app
/// runs it once it opens. Each action is its own file, so the extension and
/// the app never rewrite each other's changes.
enum ShareActionStore {
    static let actions: Set<String> = ["favorites", "playlist", "queue", "download", "open"]
    // Shared text longer than this is no link someone shared on purpose.
    static let maximumTextLength = 16 * 1024

    static var directory: URL? {
        HomeWidgetStore.groupContainer?.appendingPathComponent("ShareActions", isDirectory: true)
    }

    private static var configurationFile: URL? {
        HomeWidgetStore.groupContainer?.appendingPathComponent("share-menu.json")
    }

    static func append(action: String, text: String, in directory: URL? = directory) throws {
        guard actions.contains(action), !text.isEmpty, text.count <= maximumTextLength, let directory else {
            throw CocoaError(.fileWriteUnknown)
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let id = UUID().uuidString
        let data = try JSONEncoder().encode(QueuedShareAction(id: id, action: action, text: text))
        // The time sorts the actions in the order they were shared.
        let time = String(format: "%016llu", UInt64(Date().timeIntervalSince1970 * 1000))
        try data.write(to: directory.appendingPathComponent("\(time)-\(id).json"), options: .atomic)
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

    static func save(_ configuration: ShareMenuConfiguration) throws {
        guard let file = configurationFile else { return }
        try JSONEncoder().encode(configuration).write(to: file, options: .atomic)
    }
}
