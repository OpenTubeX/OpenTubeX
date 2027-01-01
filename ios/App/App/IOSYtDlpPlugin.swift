import Capacitor
import Darwin
import ffmpegkit
import AVFoundation
import AVKit
import CryptoKit
import Foundation
import UIKit
import UniformTypeIdentifiers
import Network

@_silgen_name("Py_Initialize") private func pyInitialize()
@_silgen_name("PyEval_SaveThread") private func pySaveThread() -> UnsafeMutableRawPointer?
@_silgen_name("PyGILState_Ensure") private func pyEnsureGIL() -> Int32
@_silgen_name("PyGILState_Release") private func pyReleaseGIL(_ state: Int32)
@_silgen_name("PyRun_SimpleStringFlags") private func pyRun(_ code: UnsafePointer<CChar>, _ flags: UnsafeMutableRawPointer?) -> Int32

/// Stores each video's playback source in its own file, next to an index that
/// the size limit and the playlist preload status read instead of every entry.
enum IOSYtDlpPlaybackCache {
    static let lock = NSLock()
    private static let expiryMarginMs = 2.0 * 60 * 1000
    private static let maxEntryBytes = 16 * 1024 * 1024
    private static let defaultMaxEntryBytes = 5 * 1024 * 1024
    // Stream URLs expire within hours, which bounds the number of entries, so
    // the cache keeps every source a large playlist preload stores until this limit.
    private static let maxTotalBytes = 500_000_000
    private static var removedPreferenceCache = false

    static var directory: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("yt-dlp-playback-cache", isDirectory: true)
    }
    private static var indexURL: URL { directory.appendingPathComponent("index.json") }
    private static func entryURL(_ videoId: String) -> URL { directory.appendingPathComponent(videoId + ".json") }
    private static var now: Double { Date().timeIntervalSince1970 * 1000 }

    static func clear() {
        lock.lock()
        defer { lock.unlock() }
        try? FileManager.default.removeItem(at: directory)
    }

    static func handle(_ call: CAPPluginCall) -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        if !removedPreferenceCache {
            // Earlier versions kept every source in one preference value.
            UserDefaults.standard.removeObject(forKey: "iosYtDlpPlaybackCache")
            removedPreferenceCache = true
        }
        let action = call.getString("action") ?? ""
        let cacheKey = call.getString("cacheKey") ?? ""
        if action == "clear" {
            try? FileManager.default.removeItem(at: directory)
            return ["ok": true]
        }
        if action == "usableUntil" {
            let videoIds = (call.getArray("videoIds") ?? []).compactMap { $0 as? String }
            return usableUntil(videoIds, cacheKey: cacheKey, requireSubtitles: call.getBool("requireSubtitles") ?? false)
        }
        let videoId = call.getString("videoId") ?? ""
        guard videoId.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { return ["ok": false] }
        switch action {
        case "get":
            guard let data = try? Data(contentsOf: entryURL(videoId)) else { return ["entry": NSNull()] }
            if let entry = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
               let expiryTime = entry["expiryTime"] as? Double, expiryTime > now,
               entry["cacheKey"] as? String == cacheKey {
                return ["entry": ["expiryTime": expiryTime, "source": entry["source"] ?? NSNull()]]
            }
            remove(videoId)
            return ["entry": NSNull()]
        case "set":
            return ["ok": set(videoId, cacheKey: cacheKey, call: call)]
        case "delete":
            remove(videoId)
            return ["ok": true]
        default:
            return ["ok": false]
        }
    }

    private static func set(_ videoId: String, cacheKey: String, call: CAPPluginCall) -> Bool {
        let expiryTime = call.getDouble("expiryTime") ?? 0
        let source = call.getObject("source") ?? [:]
        let limit = max(0, min(maxEntryBytes, call.getInt("maxEntryBytes") ?? defaultMaxEntryBytes))
        guard let data = try? JSONSerialization.data(withJSONObject: ["cacheKey": cacheKey, "expiryTime": expiryTime, "source": source]),
              data.count <= limit else {
            remove(videoId)
            return false
        }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: entryURL(videoId), options: .atomic)
        } catch {
            remove(videoId)
            return false
        }
        var records = readIndex().filter { $0["videoId"] as? String != videoId }
        records.append([
            "videoId": videoId,
            "cacheKeyHash": hash(cacheKey),
            "expiryTime": expiryTime,
            "subtitlesIncluded": source["subtitlesIncluded"] as? Bool ?? false,
            "size": data.count
        ])
        // Expired entries are otherwise only dropped when read.
        let currentTime = now
        var evicted = records.filter { currentTime >= ($0["expiryTime"] as? Double ?? 0) - expiryMarginMs }
        records.removeAll { currentTime >= ($0["expiryTime"] as? Double ?? 0) - expiryMarginMs }
        // The least recently stored entries go first.
        var totalSize = records.reduce(0) { $0 + ($1["size"] as? Int ?? 0) }
        while totalSize > maxTotalBytes, records.count > 1 {
            let record = records.removeFirst()
            totalSize -= record["size"] as? Int ?? 0
            evicted.append(record)
        }
        guard writeIndex(records) else {
            // The stored index may still list the replaced source, which the new
            // file must not appear to confirm.
            try? FileManager.default.removeItem(at: entryURL(videoId))
            return false
        }
        for record in evicted {
            if let id = record["videoId"] as? String { try? FileManager.default.removeItem(at: entryURL(id)) }
        }
        return true
    }

    private static func remove(_ videoId: String) {
        try? FileManager.default.removeItem(at: entryURL(videoId))
        let records = readIndex()
        let remaining = records.filter { $0["videoId"] as? String != videoId }
        if remaining.count != records.count { writeIndex(remaining) }
    }

    private static func usableUntil(_ videoIds: [String], cacheKey: String, requireSubtitles: Bool) -> [String: Any] {
        guard !videoIds.isEmpty else { return ["usableUntil": NSNull()] }
        var records: [String: [String: Any]] = [:]
        for record in readIndex() {
            if let id = record["videoId"] as? String { records[id] = record }
        }
        let cacheKeyHash = hash(cacheKey)
        let currentTime = now
        var usableUntil = Double.infinity
        for videoId in videoIds {
            guard let record = records[videoId],
                  record["cacheKeyHash"] as? String == cacheKeyHash,
                  let expiryTime = record["expiryTime"] as? Double,
                  currentTime < expiryTime - expiryMarginMs,
                  !requireSubtitles || record["subtitlesIncluded"] as? Bool == true,
                  FileManager.default.fileExists(atPath: entryURL(videoId).path) else {
                return ["usableUntil": NSNull()]
            }
            usableUntil = min(usableUntil, expiryTime - expiryMarginMs)
        }
        return ["usableUntil": usableUntil]
    }

    /// The stored entries, least recently stored first.
    private static func readIndex() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: indexURL) else { return [] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
    }

    @discardableResult
    private static func writeIndex(_ records: [[String: Any]]) -> Bool {
        guard let data = try? JSONSerialization.data(withJSONObject: records) else { return false }
        return (try? data.write(to: indexURL, options: .atomic)) != nil
    }

    private static func hash(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

private enum IOSYtDlpRuntime {
    private static let initialization = NSLock()
    private static var ready = false
    private static let workers = DispatchQueue(label: "org.opentubex.ytdlp", qos: .userInitiated, attributes: .concurrent)

    static func run(_ request: [String: Any], completion: @escaping (Result<[String: Any], Error>) -> Void) {
        workers.async {
            do { completion(.success(try execute(request))) }
            catch { completion(.failure(error)) }
        }
    }

    private static func execute(_ request: [String: Any]) throws -> [String: Any] {
        try initialize()
        let temporary = FileManager.default.temporaryDirectory
        let id = UUID().uuidString
        let input = temporary.appendingPathComponent("ytdlp-\(id).request.json")
        let output = temporary.appendingPathComponent("ytdlp-\(id).response.json")
        defer { try? FileManager.default.removeItem(at: input); try? FileManager.default.removeItem(at: output) }
        try JSONSerialization.data(withJSONObject: request).write(to: input, options: .atomic)
        let gil = pyEnsureGIL()
        let code = "import opentubex_ios_ytdlp; opentubex_ios_ytdlp.handle(\(String(reflecting: input.path)), \(String(reflecting: output.path)))"
        let status = code.withCString { pyRun($0, nil) }
        pyReleaseGIL(gil)
        guard status == 0, FileManager.default.fileExists(atPath: output.path) else {
            throw NSError(domain: "IOSYtDlp", code: 1, userInfo: [NSLocalizedDescriptionKey: "The bundled yt-dlp runtime failed"])
        }
        let value = try JSONSerialization.jsonObject(with: Data(contentsOf: output))
        guard let result = value as? [String: Any] else {
            throw NSError(domain: "IOSYtDlp", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid yt-dlp response"])
        }
        if let error = result["error"] as? String {
            throw NSError(domain: "IOSYtDlp", code: 3, userInfo: [NSLocalizedDescriptionKey: error])
        }
        return result
    }

    private static func initialize() throws {
        initialization.lock()
        defer { initialization.unlock() }
        if ready { return }
        let root = Bundle.main.bundleURL.appendingPathComponent("python")
        let library = root.appendingPathComponent("lib")
        guard let version = try FileManager.default.contentsOfDirectory(atPath: library.path)
            .first(where: { $0.hasPrefix("python3.") }) else {
            throw NSError(domain: "IOSYtDlp", code: 4, userInfo: [NSLocalizedDescriptionKey: "Bundled Python is missing"])
        }
        let standard = library.appendingPathComponent(version)
        let packages = Bundle.main.bundleURL.appendingPathComponent("python-packages")
        let certificates = packages.appendingPathComponent("certifi/cacert.pem")
        guard FileManager.default.fileExists(atPath: certificates.path) else {
            throw NSError(domain: "IOSYtDlp", code: 5,
                          userInfo: [NSLocalizedDescriptionKey: "Bundled certificates are missing"])
        }
        setenv("PYTHONHOME", root.path, 1)
        setenv("PYTHONPATH", [packages.path, standard.path,
                              standard.appendingPathComponent("lib-dynload").path].joined(separator: ":"), 1)
        setenv("SSL_CERT_FILE", certificates.path, 1)
        setenv("XDG_CACHE_HOME", FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].path, 1)
        pyInitialize()
        FFmpegKitConfig.setLogRedirectionStrategy(.neverPrintLogs)
        FFmpegKitConfig.setSessionHistorySize(64)
        let callback: @convention(c) (UnsafePointer<CChar>, UnsafePointer<CChar>) -> Int32 = iosFFmpegExecute
        let address = unsafeBitCast(callback, to: UInt.self)
        let code = "import opentubex_ios_ffmpeg; opentubex_ios_ffmpeg.install(\(address))"
        guard code.withCString({ pyRun($0, nil) }) == 0 else {
            _ = pySaveThread()
            throw NSError(domain: "IOSYtDlp", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "Bundled FFmpeg bridge failed to initialize"])
        }
        _ = pySaveThread()
        ready = true
    }
}

// FFmpegKit runs commands on its own workers. Waiting here releases Python's GIL
// through ctypes, and cancellation targets only this download's native session.
enum IOSFFmpeg {
    static func execute(_ args: [String], controlFile: String = "", timeout: Double? = nil) throws -> [String: Any] {
        guard let tool = args.first, ["ffmpeg", "ffprobe"].contains(tool) else {
            throw NSError(domain: "IOSYtDlp", code: 8)
        }
        if !controlFile.isEmpty && FileManager.default.fileExists(atPath: controlFile) {
            return ["returncode": 255, "stdout": "", "stderr": "Download interrupted"]
        }
        let completed = DispatchSemaphore(value: 0)
        let arguments = Array(args.dropFirst())
        let session: AbstractSession
        if tool == "ffprobe" {
            session = FFprobeKit.execute(withArgumentsAsync: arguments, withCompleteCallback: { _ in completed.signal() })
        } else {
            session = FFmpegKit.execute(withArgumentsAsync: arguments, withCompleteCallback: { _ in completed.signal() })
        }
        let deadline = timeout.map { Date().addingTimeInterval($0) }
        var timedOut = false
        while completed.wait(timeout: .now() + 0.1) == .timedOut {
            timedOut = deadline.map { Date() >= $0 } ?? false
            if timedOut || (!controlFile.isEmpty && FileManager.default.fileExists(atPath: controlFile)) {
                session.cancel()
            }
        }
        var stdout = ""
        var stderr = ""
        for case let log as Log in session.getAllLogs() ?? [] {
            // FFmpegKit routes the tools' printf output through this special level;
            // diagnostic av_log messages retain their normal severity levels.
            if log.getLevel() == -16 { stdout += log.getMessage() ?? "" }
            else { stderr += log.getMessage() ?? "" }
        }
        return ["returncode": Int(session.getReturnCode()?.getValue() ?? 1),
                "stdout": stdout, "stderr": stderr, "timedOut": timedOut]
    }
}

@_cdecl("opentubex_ios_ffmpeg_execute")
private func iosFFmpegExecute(_ input: UnsafePointer<CChar>, _ output: UnsafePointer<CChar>) -> Int32 {
    do {
        let request = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: String(cString: input))))
        guard let value = request as? [String: Any], let args = value["args"] as? [String] else { return 1 }
        let result = try IOSFFmpeg.execute(args, controlFile: value["controlFile"] as? String ?? "",
                                          timeout: value["timeout"] as? Double)
        try JSONSerialization.data(withJSONObject: result).write(to: URL(fileURLWithPath: String(cString: output)), options: .atomic)
        return 0
    } catch { return 1 }
}

enum IOSYtDlpExporter {
    private static func canonicalURL(_ url: URL) throws -> URL {
        var existing = url.standardizedFileURL
        var suffix: [String] = []
        while !FileManager.default.fileExists(atPath: existing.path) && existing.path != "/" {
            suffix.append(existing.lastPathComponent)
            existing = existing.deletingLastPathComponent()
        }
        guard let resolved = realpath(existing.path, nil) else {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        defer { free(resolved) }
        // Foundation can strip /private only for existing paths. realpath plus
        // the missing suffix keeps roots and new export paths in the same form.
        return suffix.reversed().reduce(URL(fileURLWithPath: String(cString: resolved))) {
            $0.appendingPathComponent($1)
        }
    }

    static func copy(_ names: [String], from staging: URL, to target: URL, videoId: String) throws
        -> (destinations: [String], files: [[String: Any]], sizeBytes: Int64, createdDirectories: [String]) {
        var destinations: [String] = []
        var createdDirectories: [String] = []
        var files: [[String: Any]] = []
        var size: Int64 = 0
        do {
            let sourceRoot = try canonicalURL(staging).path + "/"
            let targetRoot = try canonicalURL(target).path + "/"
            for name in names {
                let source = try canonicalURL(staging.appendingPathComponent(name))
                var destination = try canonicalURL(target.appendingPathComponent(name))
                guard !name.isEmpty, !name.hasPrefix("/"), !name.split(separator: "/").contains(".."),
                      source.path.hasPrefix(sourceRoot), destination.path.hasPrefix(targetRoot) else {
                    throw NSError(domain: "IOSYtDlp", code: 8,
                                  userInfo: [NSLocalizedDescriptionKey: "Invalid downloaded file name"])
                }
                var parent = destination.deletingLastPathComponent()
                var missingParents: [String] = []
                while parent.path.hasPrefix(targetRoot) && !FileManager.default.fileExists(atPath: parent.path) {
                    missingParents.append(parent.path)
                    parent = parent.deletingLastPathComponent()
                }
                createdDirectories.append(contentsOf: missingParents.reversed())
                try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
                var duplicate = 2
                while FileManager.default.fileExists(atPath: destination.path) {
                    let suffix = source.pathExtension.isEmpty ? "" : ".\(source.pathExtension)"
                    destination = destination.deletingLastPathComponent().appendingPathComponent("\(source.deletingPathExtension().lastPathComponent) (\(duplicate))\(suffix)")
                    duplicate += 1
                }
                try FileManager.default.copyItem(at: source, to: destination)
                size += Int64((try? source.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
                destinations.append(destination.path)
                files.append(["path": destination.path, "relativePath": String(destination.path.dropFirst(targetRoot.count)), "videoId": videoId,
                              "extension": destination.pathExtension, "available": true])
            }
        } catch {
            rollback(destinations, createdDirectories: createdDirectories)
            throw error
        }
        return (destinations, files, size, createdDirectories)
    }

    static func rollback(_ destinations: [String], createdDirectories: [String]) {
        for path in destinations { try? FileManager.default.removeItem(atPath: path) }
        for path in createdDirectories.reversed() {
            // Remove only empty folders; preserve files added during the export.
            path.withCString { _ = rmdir($0) }
        }
    }
}

private final class IOSScopedPlayerController: AVPlayerViewController {
    var releaseFile: (() -> Void)?

    private func finishPlayback() {
        player?.pause()
        releaseFile?()
        releaseFile = nil
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || presentingViewController == nil { finishPlayback() }
    }

    deinit { releaseFile?() }
}

@objc(IOSYtDlpPlugin)
public final class IOSYtDlpPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    public let identifier = "IOSYtDlpPlugin"
    public let jsName = "YtDlp"
    public let pluginMethods: [CAPPluginMethod] = [
        "info", "extract", "registerMedia", "download", "list", "log", "configure", "control", "queue", "clear", "deletePartialFiles", "remove", "share", "play", "openFiles", "closeFiles", "chooseLocalTwitchVodFile", "addLocalTwitchVod", "cache", "fetchRumblePage", "passRumbleChallenge"
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    private let exports = DispatchQueue(label: "org.opentubex.ytdlp.export", qos: .userInitiated)
    /// The exports that wait for others in `exports`, by download. Pausing or cancelling one takes it out.
    private var waitingExports: [Int: UUID] = [:]
    private var records: [Int: [String: Any]] = [:]
    private var nextId = 0
    private var running: Set<Int> = []
    // A playlist takes several slots for parallel parts and frees them as its parts finish.
    private var slots: [Int: Int] = [:]
    private var configuration: [String: Any] = [:]
    private let networkMonitor = NWPathMonitor()
    /// The network that the device uses, nil without one or until the monitor reports it
    private var network: NetworkKind?
    /// Reads the progress of the running downloads, and runs only while there are some.
    private var timer: Timer?
    /// When the downloads were last saved, in seconds since the device started
    private var savedAt: TimeInterval = 0
    /// Whether the downloads have progress that isn't saved yet
    private var hasUnsavedProgress = false
    private let storageKey = "iosYtDlpDownloads"
    /// What a running download does, which saved and ended records drop
    private static let activityKeys = ["step", "output", "stepStartedAt"]
    /// The files that the page plays or reads, by the token that closes them
    private var openedFiles: [String: OpenedFiles] = [:]
    /// The last video and the last chat picked for `addLocalTwitchVod`, which stay open for the page to read them
    private var pickedFiles: [String: (token: String, opened: OpenedFiles)] = [:]
    private var pickerCall: CAPPluginCall?
    /// Downloads whose yt-dlp log this app session kept, oldest first
    private var loggedIDs: [Int] = []
    private static let maxLoggedDownloads = 50
    private static let maxLogLines = 1000

    private func onMain(_ operation: @escaping () -> Void) -> Bool {
        if Thread.isMainThread { return false }
        DispatchQueue.main.async(execute: operation)
        return true
    }

    public override func load() {
        if onMain({ self.load() }) { return }
        if let data = UserDefaults.standard.data(forKey: storageKey),
           let saved = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
           let raw = saved["records"] as? [String: [String: Any]] {
            records = Dictionary(uniqueKeysWithValues: raw.compactMap { key, value in
                guard let id = Int(key) else { return nil }
                var record = value
                if ["preparing", "downloading", "processing", "pausing"].contains(record["status"] as? String ?? "") {
                    record["status"] = "paused"
                }
                for key in Self.activityKeys { record[key] = nil }
                if let reference = record["folder"] as? String,
                   let target = try? directory(reference),
                   let saved = record["destinations"] as? [String], !saved.isEmpty {
                    let savedFiles = record["files"] as? [[String: Any]] ?? []
                    let destinations = saved.enumerated().map { index, path in
                        let relative = index < savedFiles.count ? savedFiles[index]["relativePath"] as? String : nil
                        return target.appendingPathComponent(relative ?? URL(fileURLWithPath: path).lastPathComponent).path
                    }
                    record["destinations"] = destinations
                    record["destination"] = destinations.last
                    if var files = record["files"] as? [[String: Any]] {
                        for index in files.indices where index < destinations.count { files[index]["path"] = destinations[index] }
                        record["files"] = files
                    }
                }
                return (id, record)
            })
            nextId = saved["nextId"] as? Int ?? records.keys.max() ?? 0
        }
        // Logs are kept only while the app runs
        try? FileManager.default.removeItem(at: Self.logFolder)
        // Downloads removed while their files were deleted can leave some behind.
        discardPartialFiles(failed: false)
        networkMonitor.pathUpdateHandler = { [weak self] path in
            // Low Data Mode is how a Wi-Fi network is marked as metered
            self?.networkChanged(path.status != .satisfied ? nil : path.isExpensive || path.isConstrained ? .metered : .unmetered)
        }
        networkMonitor.start(queue: .main)
    }

    deinit {
        timer?.invalidate()
        networkMonitor.cancel()
    }

    enum NetworkKind { case metered, unmetered }

    func networkChanged(_ network: NetworkKind?) {
        guard network != self.network else { return }
        self.network = network
        // Restored downloads must not start before the page has sent the setting
        guard !configuration.isEmpty else { return }
        requeueOnMeteredNetwork()
        startNext()
    }

    private var waitsForUnmeteredNetwork: Bool { configuration["requireUnmetered"] as? Bool == true && network != .unmetered }

    /// Puts running downloads back in the queue once the network is metered. They keep their partial files.
    private func requeueOnMeteredNetwork() {
        guard waitsForUnmeteredNetwork, network == .metered else { return }
        for id in running where !isInterrupted(id) && usesNetwork(id) {
            // Without the control file it would go on, so the next refresh tries again
            guard (try? Data().write(to: controlFile(for: id))) != nil else { continue }
            records[id]?["status"] = "queued"
            for key in Self.currentVideoKeys + Self.activityKeys { records[id]?[key] = nil }
            publish(id)
        }
        refreshWaiting()
    }

    /// Most processing works on files that are downloaded already. The status is that of only one part of a playlist.
    private func usesNetwork(_ id: Int) -> Bool {
        if let data = try? Data(contentsOf: progressFile(for: id)),
           let progress = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let usesNetwork = progress["usesNetwork"] as? Bool { return usesNetwork }
        // Until the first progress
        return ["preparing", "downloading"].contains(records[id]?["status"] as? String ?? "")
    }

    /// Marks the queued downloads that wait for an unmetered network
    private func refreshWaiting() {
        let waitingFor = waitsForUnmeteredNetwork ? "unmetered" : nil
        let changed = queueIDs(with: ["queued"]).filter { records[$0]?["waitingFor"] as? String != waitingFor }
        for id in changed {
            records[id]?["waitingFor"] = waitingFor
            publish(id, saving: false)
        }
        if !changed.isEmpty { persist() }
    }

    /// Whether a running download was paused, cancelled or requeued, which its run ends for
    private func isInterrupted(_ id: Int) -> Bool {
        ["pausing", "cancelled", "queued"].contains(records[id]?["status"] as? String ?? "")
    }

    private func persist() {
        savedAt = ProcessInfo.processInfo.systemUptime
        hasUnsavedProgress = false
        let value: [String: Any] = ["nextId": nextId,
                                    "records": Dictionary(uniqueKeysWithValues: records.map { id, record in
                                        (String(id), record.filter { !Self.activityKeys.contains($0.key) })
                                    })]
        if let data = try? JSONSerialization.data(withJSONObject: value) {
            UserDefaults.standard.set(data, forKey: storageKey)
        }
    }

    private func publish(_ id: Int, saving: Bool = true) {
        guard let record = sharedRecord(id) else { return }
        if saving { persist() }
        notifyListeners("downloadStatus", data: record)
    }

    /// A record as the renderer gets it. Logs stay only until the app quits, so it says which have one.
    private func sharedRecord(_ id: Int) -> [String: Any]? {
        guard var record = records[id] else { return nil }
        if loggedIDs.contains(id) { record["hasLog"] = true }
        let files = record["files"] as? [[String: Any]] ?? []
        // The chat of a Twitch VOD is one of its files, whose paths change with the folder's
        record["chatFile"] = files.first { $0["chat"] as? Bool == true && $0["available"] as? Bool != false }?["path"]
        if record["imported"] as? Bool == true {
            record["files"] = files.filter { $0["chat"] as? Bool != true }.map { file in file.filter { $0.key != "bookmark" } }
        }
        return record
    }

    /// Files outside the app, which it can only reach until `release`
    private struct OpenedFiles {
        let urls: [URL]
        /// Their IDs in the app's media scheme
        private var served: [String] = []
        private let stopAccess: () -> Void

        init(urls: [URL], stopAccess: @escaping () -> Void) {
            self.urls = urls
            self.stopAccess = stopAccess
        }

        /// The address that the page loads the file from
        mutating func serve(_ url: URL) -> String {
            let file = IOSNetwork.shared.prepareFile(url)
            served.append(file.id)
            return file.url
        }

        func release() {
            for id in served { IOSNetwork.shared.releaseFile(id) }
            stopAccess()
        }
    }

    /// Reaches the files of a record: those of a download through the folder the user chose for
    /// downloads, and those of an added VOD each on its own.
    private func reachFiles(_ record: [String: Any]) -> OpenedFiles? {
        let files = record["files"] as? [[String: Any]] ?? []
        guard record["imported"] as? Bool == true else {
            guard let target = try? directory(record["folder"] as? String ?? "") else { return nil }
            let accessed = target.startAccessingSecurityScopedResource()
            guard accessed || FileManager.default.isReadableFile(atPath: target.path) else { return nil }
            return OpenedFiles(urls: files.map { URL(fileURLWithPath: $0["path"] as? String ?? "") },
                               stopAccess: { if accessed { target.stopAccessingSecurityScopedResource() } })
        }
        var accessed: [URL] = []
        let urls = files.map { file -> URL in
            var stale = false
            guard let encoded = file["bookmark"] as? String, let bytes = Data(base64Encoded: encoded),
                  let url = try? URL(resolvingBookmarkData: bytes, options: [], bookmarkDataIsStale: &stale) else {
                return URL(fileURLWithPath: file["path"] as? String ?? "")
            }
            if url.startAccessingSecurityScopedResource() { accessed.append(url) }
            return url
        }
        return OpenedFiles(urls: urls, stopAccess: { for url in accessed { url.stopAccessingSecurityScopedResource() } })
    }

    /// Opens a downloaded file and its saved chat for the page that plays it, until `closeFiles`.
    @objc func openFiles(_ call: CAPPluginCall) {
        if onMain({ self.openFiles(call) }) { return }
        guard let record = records[call.getInt("id") ?? -1], record["status"] as? String == "completed",
              let files = record["files"] as? [[String: Any]],
              let index = files.firstIndex(where: { $0["path"] as? String == call.getString("path") }),
              var opened = reachFiles(record) else { call.resolve([:]); return }
        guard FileManager.default.isReadableFile(atPath: opened.urls[index].path) else {
            opened.release()
            call.resolve([:])
            return
        }
        let token = UUID().uuidString
        var result = ["token": token, "url": opened.serve(opened.urls[index])]
        if let chat = files.firstIndex(where: { $0["chat"] as? Bool == true }),
           FileManager.default.isReadableFile(atPath: opened.urls[chat].path) {
            result["chatUrl"] = opened.serve(opened.urls[chat])
        }
        openedFiles[token] = opened
        call.resolve(result)
    }

    @objc func closeFiles(_ call: CAPPluginCall) {
        if onMain({ self.closeFiles(call) }) { return }
        openedFiles.removeValue(forKey: call.getString("token") ?? "")?.release()
        call.resolve()
    }

    @objc func chooseLocalTwitchVodFile(_ call: CAPPluginCall) {
        if onMain({ self.chooseLocalTwitchVodFile(call) }) { return }
        guard pickerCall == nil, let controller = bridge?.viewController, controller.presentedViewController == nil else {
            call.reject("Another dialog is already open")
            return
        }
        // Files doesn't know the type of every chat file, such as compressed ones
        let types: [UTType] = call.getString("kind") == "media" ? [.movie, .audio] : [.json, .gzip, .data]
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types)
        picker.delegate = self
        picker.presentationController?.delegate = self
        picker.allowsMultipleSelection = false
        pickerCall = call
        controller.present(picker, animated: true)
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pickerCall else { return }
        pickerCall = nil
        guard let url = urls.first else { call.resolve([:]); return }
        guard let picked = rememberPickedFile(url, kind: call.getString("kind") ?? "") else {
            call.reject("The file can't be read")
            return
        }
        call.resolve(picked)
    }

    /// What the page gets of a picked file, or nil when the app can't read it.
    func rememberPickedFile(_ url: URL, kind: String) -> [String: String]? {
        let accessed = url.startAccessingSecurityScopedResource()
        var opened = OpenedFiles(urls: [url], stopAccess: { if accessed { url.stopAccessingSecurityScopedResource() } })
        guard FileManager.default.isReadableFile(atPath: url.path) else {
            opened.release()
            return nil
        }
        let token = UUID().uuidString
        let address = opened.serve(url)
        pickedFiles[kind]?.opened.release()
        pickedFiles[kind] = (token, opened)
        return ["token": token, "name": url.lastPathComponent, "url": address]
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pickerCall?.resolve([:])
        pickerCall = nil
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        pickerCall?.resolve([:])
        pickerCall = nil
    }

    /// Lists a Twitch VOD that the user has on the device already, with its chat, as a completed
    /// download, like addLocalTwitchVod in src/main/ytDlpDownloads.js. Its files stay where they are.
    @objc func addLocalTwitchVod(_ call: CAPPluginCall) {
        if onMain({ self.addLocalTwitchVod(call) }) { return }
        let videoId = call.getString("videoId") ?? ""
        guard videoId.range(of: "^[0-9]{1,20}$", options: .regularExpression) != nil,
              let pickedMedia = pickedFiles["media"], pickedMedia.token == call.getString("media"),
              let pickedChat = pickedFiles["chat"], pickedChat.token == call.getString("chat"),
              let media = pickedMedia.opened.urls.first, let chat = pickedChat.opened.urls.first else {
            call.resolve(["error": "ENOENT"])
            return
        }
        do {
            let title = call.getString("title") ?? media.deletingPathExtension().lastPathComponent
            let mode = call.getBool("audioOnly") == true ? "audio" : "video"
            var file: [String: Any] = ["path": media.path, "videoId": videoId, "title": title, "author": call.getString("author") ?? "",
                                       "extension": media.pathExtension, "available": true,
                                       "bookmark": try media.bookmarkData(options: .minimalBookmark).base64EncodedString()]
            for key in ["duration", "width", "height"] {
                if let value = call.getDouble(key), value > 0 { file[key] = value }
            }
            let chatFile: [String: Any] = ["path": chat.path, "videoId": videoId, "extension": chat.pathExtension, "chat": true, "available": true,
                                           "bookmark": try chat.bookmarkData(options: .minimalBookmark).base64EncodedString()]
            // Adding the same file again updates it, such as with another chat
            let previous = records.first { $0.value["imported"] as? Bool == true && $0.value["destination"] as? String == media.path }?.key
            let id = previous ?? { nextId += 1; return nextId }()
            records[id] = [
                "id": id, "imported": true, "status": "completed", "percent": 100, "started": true, "mode": mode, "title": title,
                "retryPayload": ["videoId": "", "externalUrl": "https://www.twitch.tv/videos/\(videoId)", "title": title, "mode": mode,
                                 // A part of the video, such as a clip, whose chat starts later
                                 "startTime": call.getString("startTime") ?? "", "endTime": call.getString("endTime") ?? ""],
                "thumbnail": "", "videoId": "", "playlistId": "", "playlistKey": "", "template": "", "queuePosition": id,
                "destination": media.path, "destinations": [media.path], "files": [file, chatFile],
                "sizeBytes": (try? media.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0,
                "completedAt": Int(Date().timeIntervalSince1970 * 1000), "errorMessage": NSNull()
            ]
            publish(id)
            for picked in pickedFiles.values { picked.opened.release() }
            pickedFiles = [:]
            call.resolve(["id": id])
        } catch { call.reject(error.localizedDescription) }
    }

    private func directory(_ reference: String) throws -> URL {
        // The app's folder in Files, until the user chooses another one
        if reference.isEmpty { return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }
        guard let data = reference.data(using: .utf8),
              let object = try JSONSerialization.jsonObject(with: data) as? [String: String],
              let encoded = object["bookmark"], let bytes = Data(base64Encoded: encoded) else {
            throw NSError(domain: "IOSYtDlp", code: 5, userInfo: [NSLocalizedDescriptionKey: "Choose a download folder in Files"])
        }
        var stale = false
        return try URL(resolvingBookmarkData: bytes, options: [], bookmarkDataIsStale: &stale)
    }

    private func folder(for id: Int) -> URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("yt-dlp-downloads", isDirectory: true)
            .appendingPathComponent(String(id), isDirectory: true)
    }

    private func controlFile(for id: Int) -> URL { folder(for: id).appendingPathComponent("control") }
    private func progressFile(for id: Int) -> URL { folder(for: id).appendingPathComponent("progress.json") }
    // Outside the staging folder, which a completed download deletes
    private static let logFolder = FileManager.default.temporaryDirectory
        .appendingPathComponent("yt-dlp-download-logs", isDirectory: true)
    private func logFile(for id: Int) -> URL { Self.logFolder.appendingPathComponent("\(id).log") }

    private func startLog(for id: Int) {
        loggedIDs.removeAll { $0 == id }
        loggedIDs.append(id)
        while loggedIDs.count > Self.maxLoggedDownloads { removeLog(for: loggedIDs[0]) }
        try? FileManager.default.createDirectory(at: Self.logFolder, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: logFile(for: id))
    }

    private func removeLog(for id: Int) {
        loggedIDs.removeAll { $0 == id }
        try? FileManager.default.removeItem(at: logFile(for: id))
    }

    /// yt-dlp's output of the download's latest run in this app session, or null without one
    @objc func log(_ call: CAPPluginCall) {
        if onMain({ self.log(call) }) { return }
        let id = call.getInt("id") ?? -1
        guard loggedIDs.contains(id), let data = try? Data(contentsOf: logFile(for: id)) else {
            call.resolve(["lines": NSNull()])
            return
        }
        let lines = String(decoding: data, as: UTF8.self).split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        call.resolve(["lines": Array(lines.dropLast(lines.last == "" ? 1 : 0).suffix(Self.maxLogLines))])
    }

    @objc func info(_ call: CAPPluginCall) {
        IOSYtDlpRuntime.run(["operation": "version"]) { result in
            DispatchQueue.main.async {
                let version: String?
                switch result {
                case .success(let info): version = info["version"] as? String
                case .failure: version = nil
                }
                let binary: [String: Any] = ["source": "managed", "available": version != nil,
                                              "path": "", "version": (version as Any?) ?? NSNull(), "supportedBrowsers": []]
                let tools = (try? result.get()["tools"]) as? [String: [String: Any]] ?? [:]
                let unavailable: [String: Any] = ["source": "managed", "available": false, "path": "", "version": NSNull()]
                call.resolve(["ytDlp": binary, "ffmpeg": tools["ffmpeg"] ?? unavailable, "ffprobe": tools["ffprobe"] ?? unavailable])
            }
        }
    }

    /// yt-dlp's `peertube:<host>:<id>` form, which `ytDlpMediaInput` in src/ytDlpArguments.js
    /// passes for PeerTube videos. Like `peerTubeHost` in src/platforms/peertube.js, the host is a
    /// DNS name outside the local network whose last label contains a letter and isn't a hex
    /// number, which URL parsers and yt-dlp read as an IPv4 address such as `0x7f.0x1`.
    static func isPeerTubeTarget(_ target: String) -> Bool {
        let parts = target.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3, parts[0] == "peertube", parts[1].count <= 253 else { return false }
        let host = parts[1], id = parts[2]
        let label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
        guard host.range(of: "^(?:\(label)\\.)+(?=[a-z0-9-]*[a-z])\(label)$", options: .regularExpression) != nil,
              host.range(of: "\\.0x[0-9a-f]*$", options: .regularExpression) == nil,
              !["localhost", "local", "internal", "home.arpa"].contains(where: { host == $0 || host.hasSuffix(".\($0)") }) else {
            return false
        }
        return id.range(of: "^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[1-9A-HJ-NP-Za-km-z]{22})$",
                        options: .regularExpression) != nil
    }

    @objc func extract(_ call: CAPPluginCall) {
        guard let args = call.getArray("args") as? [String], let urlString = args.last, urlString.count <= 8192,
              Self.isPeerTubeTarget(urlString) || (URL(string: urlString).map {
                  ["http", "https"].contains($0.scheme ?? "") && $0.user == nil && $0.password == nil
              } ?? false) else {
            call.reject("Invalid media URL")
            return
        }
        IOSYtDlpRuntime.run(["operation": "extract", "args": args]) { result in
            DispatchQueue.main.async {
                switch result {
                case .success(let value): call.resolve(value)
                case .failure(let error): call.reject(error.localizedDescription)
                }
            }
        }
    }

    @objc func registerMedia(_ call: CAPPluginCall) {
        if onMain({ self.registerMedia(call) }) { return }
        guard let formats = call.getArray("formats") as? [[String: Any]], formats.count <= 200 else {
            call.reject("Invalid media formats")
            return
        }
        var urls: [String] = []
        for format in formats {
            guard let raw = format["url"] as? String, raw.count <= 8192,
                  let url = URL(string: raw), url.scheme == "https", url.user == nil, url.password == nil else {
                call.reject("Invalid media URL")
                return
            }
            var request = URLRequest(url: url)
            request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            if let headers = format["http_headers"] as? [String: String] {
                for (name, value) in headers where !["host", "cookie", "range"].contains(name.lowercased()) && name.count < 100 && value.count < 4096 {
                    request.setValue(value, forHTTPHeaderField: name)
                }
            }
            let id = IOSNetwork.shared.prepareExternal(request)
            urls.append("capacitor://localhost/_opentubex_media/\(id)")
        }
        call.resolve(["urls": urls])
    }

    @objc func configure(_ call: CAPPluginCall) {
        if onMain({ self.configure(call) }) { return }
        configuration = call.getObject("configuration") as? [String: Any] ?? [:]
        if let restored = call.getObject("resumeArguments") as? [String: [String]] {
            for (key, args) in restored {
                if let id = Int(key), records[id] != nil, records[id]?["args"] == nil {
                    records[id]?["args"] = args
                }
            }
            persist()
        }
        if let failures = call.getObject("failedResumeArguments") as? [String: String] {
            for (key, message) in failures {
                guard let id = Int(key), let record = records[id], record["args"] == nil,
                      ["queued", "paused"].contains(record["status"] as? String ?? "") else { continue }
                records[id]?["status"] = "failed"
                records[id]?["errorMessage"] = message
                publish(id)
            }
        }
        call.resolve()
        startNext()
    }

    @objc func download(_ call: CAPPluginCall) {
        if onMain({ self.download(call) }) { return }
        // The renderer sends its current settings, which can arrive before its separate configure call
        if let current = call.getObject("configuration") as? [String: Any] { configuration = current }
        guard let payload = call.getObject("payload") as? [String: Any],
              let mode = payload["mode"] as? String, ["video", "audio", "subtitles", "custom"].contains(mode),
              let args = call.getArray("args") as? [String] else {
            call.resolve(["error": "downloads-disabled"])
            return
        }
        if let raw = payload["externalUrl"] {
            guard let external = raw as? String, external.count <= 8192,
                  let url = URL(string: external), ["http", "https"].contains(url.scheme ?? ""),
                  url.host != nil, url.user == nil, url.password == nil else {
                call.resolve(["error": "INVALID_MEDIA_URL"])
                return
            }
        }
        guard configuration["enabled"] as? Bool == true else {
            call.resolve(["error": "downloads-disabled"])
            return
        }
        // A template can have its own folder
        let templateFolder = payload["folder"] as? String ?? ""
        let reference = templateFolder.isEmpty ? configuration["folder"] as? String ?? "" : templateFolder
        do { _ = try directory(reference) }
        catch { call.resolve(["error": "download-folder-required"]); return }
        var retryID = call.getInt("retryDownloadId")
        if payload["automatic"] as? Bool == true {
            let earlier = records.filter { $0.value["videoId"] as? String == payload["videoId"] as? String }
            if earlier.values.contains(where: { !["failed", "cancelled"].contains($0["status"] as? String ?? "") }) {
                call.resolve(["skipped": "already-downloaded"])
                return
            }
            // Every feed refresh can try a failed one again, which would add a record each time.
            // One with files keeps its record, as it is what lists and removes them.
            retryID = retryID ?? earlier.first { id, record in
                !running.contains(id) && (record["retryPayload"] as? [String: Any])?["automatic"] as? Bool == true &&
                    (record["destinations"] as? [String] ?? []).isEmpty
            }?.key
        }
        let id = retryID ?? { nextId += 1; return nextId }()
        if running.contains(id) { call.resolve(["error": "download-active"]); return }
        var record: [String: Any] = [
            "id": id, "status": "queued", "percent": 0, "started": false,
            "retryPayload": payload, "args": args, "mode": mode, "title": payload["title"] ?? "",
            "thumbnail": payload["thumbnail"] ?? "", "videoId": payload["videoId"] ?? "",
            "playlistId": payload["playlistId"] ?? "", "playlistKey": payload["playlistKey"] ?? "",
            "template": payload["template"] ?? "", "folder": reference,
            "destinations": [], "files": [], "queuePosition": id,
            // how many parts of a playlist can download at the same time
            "partLimit": min(10, max(1, call.getInt("partLimit") ?? 1))
        ]
        record["errorMessage"] = NSNull()
        records[id] = record
        publish(id)
        startNext()
        call.resolve(["id": id, "waitingFor": records[id]?["waitingFor"] ?? NSNull()])
    }

    private func startNext() {
        refreshWaiting()
        if waitsForUnmeteredNetwork { return }
        let limit = min(10, max(1, configuration["concurrency"] as? Int ?? 1))
        let usedSlots = slots.values.reduce(0, +)
        guard usedSlots < limit,
              let id = queueIDs(with: ["queued"]).first(where: { !running.contains($0) && records[$0]?["args"] != nil }),
              let payload = records[id]?["retryPayload"] as? [String: Any],
              let args = records[id]?["args"] as? [String] else { return }
        let parts = min(max(1, records[id]?["partLimit"] as? Int ?? 1), limit - usedSlots)
        running.insert(id)
        slots[id] = parts
        if timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.refreshProgress() }
        }
        let staging = folder(for: id)
        try? FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: controlFile(for: id))
        try? FileManager.default.removeItem(at: progressFile(for: id))
        records[id]?["status"] = "preparing"
        records[id]?["percent"] = 0
        records[id]?["speed"] = NSNull()
        records[id]?["eta"] = NSNull()
        records[id]?["started"] = true
        for key in Self.activityKeys { records[id]?[key] = nil }
        records[id]?["stepStartedAt"] = Int(Date().timeIntervalSince1970 * 1000)
        startLog(for: id)
        publish(id)
        IOSYtDlpRuntime.run(["operation": "download", "payload": payload, "args": args,
                             "bandwidth": configuration["bandwidth"] ?? "",
                             "translateCaptions": configuration["translateCaptions"] as? Bool ?? false,
                             "concurrency": limit, "parts": parts,
                             "staging": staging.path, "progressFile": progressFile(for: id).path,
                             "controlFile": controlFile(for: id).path, "logFile": logFile(for: id).path]) { [weak self] result in
            switch result {
            case .success(let value):
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    if self.isInterrupted(id) {
                        self.finish(id, result: .success(value))
                        return
                    }
                    try? FileManager.default.removeItem(at: self.progressFile(for: id))
                    self.records[id]?["status"] = "processing"
                    self.records[id]?["percent"] = 0
                    self.records[id]?["speed"] = NSNull()
                    self.records[id]?["eta"] = NSNull()
                    // The export copies the files into the chosen folder
                    self.records[id]?["step"] = "Save"
                    self.records[id]?["output"] = nil
                    self.records[id]?["stepStartedAt"] = Int(Date().timeIntervalSince1970 * 1000)
                    self.publish(id)
                    self.finish(id, result: .success(value))
                }
            case .failure:
                DispatchQueue.main.async { self?.finish(id, result: result) }
            }
        }
        startNext()
    }

    private func queuePosition(_ id: Int) -> Int {
        records[id]?["queuePosition"] as? Int ?? id
    }

    private func queueIDs(with statuses: Set<String>) -> [Int] {
        records.keys.filter { statuses.contains(records[$0]?["status"] as? String ?? "") }
            .sorted { queuePosition($0) < queuePosition($1) ||
                (queuePosition($0) == queuePosition($1) && $0 < $1) }
    }

    private static let currentVideoKeys = ["currentVideoId", "currentTitle", "playlistIndex", "playlistCount", "activeVideos"]

    private func refreshProgress() {
        requeueOnMeteredNetwork()
        for id in running {
            // A download that just failed keeps its progress file and is still listed as
            // running until finish() cleans up, but must not go back to preparing.
            guard ["preparing", "downloading", "processing"].contains(records[id]?["status"] as? String ?? ""),
                  let data = try? Data(contentsOf: progressFile(for: id)),
                  let progress = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            let previous = records[id]?["percent"] as? Double ?? 0
            let percent = progress["percent"] as? Double ?? 0
            // A playlist can move to the next video between two refreshes without a percent change.
            if abs(percent - previous) < 0.1 && records[id]?["status"] as? String == "downloading"
                && progress["status"] as? String == "downloading"
                && records[id]?["currentVideoId"] as? String == progress["currentVideoId"] as? String
                && records[id]?["playlistIndex"] as? Int == progress["playlistIndex"] as? Int
                // The other parts of a split playlist show their own progress.
                && records[id]?["activeVideos"] as? NSArray == progress["activeVideos"] as? NSArray
                // A retry or wait stops the transfer, which only its line shows.
                && records[id]?["step"] as? String == progress["step"] as? String
                && records[id]?["output"] as? String == progress["output"] as? String
                // A finished part lowers the combined speed of a split playlist.
                && max(1, progress["activeParts"] as? Int ?? 1) >= (slots[id] ?? 1) { continue }
            // An interrupted download names the video it stopped at, so the next video of a playlist is saved at once.
            // Only YouTube videos have an ID here.
            let isNextVideo = records[id]?["currentVideoId"] as? String != progress["currentVideoId"] as? String ||
                records[id]?["playlistIndex"] as? Int != progress["playlistIndex"] as? Int
            records[id]?["status"] = progress["status"] ?? "downloading"
            records[id]?["percent"] = percent
            records[id]?["speed"] = progress["speed"] ?? NSNull()
            records[id]?["eta"] = progress["eta"] ?? NSNull()
            for key in Self.currentVideoKeys + Self.activityKeys { records[id]?[key] = progress[key] }
            hasUnsavedProgress = true
            publish(id, saving: isNextVideo)
        }
        // Saving rewrites every download, so an interrupted one may lose its last seconds of progress.
        if hasUnsavedProgress && ProcessInfo.processInfo.systemUptime - savedAt >= 10 { persist() }
        // Finished parts free their slots for other downloads. The last one stays
        // claimed until the export finishes.
        var released = false
        for id in running {
            guard let held = slots[id], held > 1,
                  let data = try? Data(contentsOf: progressFile(for: id)),
                  let progress = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let active = progress["activeParts"] as? Int, max(1, active) < held else { continue }
            slots[id] = max(1, active)
            released = true
        }
        if released { startNext() }
    }

    /// Frees the slots of a download that just ended, publishes it, and starts the next one. Call it in the
    /// same main thread step that sets the final status, since the page can retry or remove an ended download
    /// at once. Returns where the partial files of a completed or canceled download are now, for the caller to
    /// delete, so a retry that starts meanwhile cannot use them.
    private func release(_ id: Int) -> URL? {
        records[id]?["activeVideos"] = nil
        for key in Self.activityKeys { records[id]?[key] = nil }
        running.remove(id)
        slots[id] = nil
        var discarded: URL?
        if ["completed", "cancelled"].contains(records[id]?["status"] as? String ?? "") {
            let target = Self.discardedFolder(for: id, in: folder(for: id).deletingLastPathComponent())
            if (try? FileManager.default.moveItem(at: folder(for: id), to: target)) != nil {
                discarded = target
            } else {
                try? FileManager.default.removeItem(at: folder(for: id))
            }
        }
        publish(id)
        startNext()
        if running.isEmpty {
            timer?.invalidate()
            timer = nil
        }
        return discarded
    }

    private func finish(_ id: Int, result: Result<[String: Any], Error>) {
        // Every part has finished, but progress can miss that when they finish between
        // two refreshes. Keep one slot until the export finishes.
        if (slots[id] ?? 0) > 1 {
            slots[id] = 1
            startNext()
        }
        let staging = folder(for: id)
        let reference = records[id]?["folder"] as? String ?? ""
        let videoId = records[id]?["videoId"] as? String ?? ""
        // Losing the network that it needs doesn't fail a download, which waits for the next one. A playlist
        // lists the videos that it couldn't download as skipped, whatever the reason, so it waits as well
        // instead of completing without those that only lost the network.
        let failed = (try? result.get()).map { $0["skippedError"] is String && $0["filesListed"] as? Bool == true } ?? true
        if failed && waitsForUnmeteredNetwork && !isInterrupted(id) {
            records[id]?["status"] = "queued"
            for key in Self.currentVideoKeys { records[id]?[key] = nil }
        }
        let interrupted = isInterrupted(id)
        // Keep the job running until a rollback has finished.
        let work: () -> Void = {
            var failure: Error?
            var completed = false
            var discarded: URL?
            if !interrupted {
                do {
                    let value = try result.get()
                    let names = value["files"] as? [String] ?? []
                    if names.isEmpty { throw NSError(domain: "IOSYtDlp", code: 6, userInfo: [NSLocalizedDescriptionKey: "No file was downloaded"]) }
                    let target = try self.directory(reference)
                    let accessed = target.startAccessingSecurityScopedResource()
                    defer { if accessed { target.stopAccessingSecurityScopedResource() } }
                    guard accessed || FileManager.default.isWritableFile(atPath: target.path) else {
                        throw NSError(domain: "IOSYtDlp", code: 7, userInfo: [NSLocalizedDescriptionKey: "The download folder is unavailable"])
                    }
                    let chatName = value["chatFile"] as? String
                    var exported = try IOSYtDlpExporter.copy(names.filter { $0 != chatName }, from: staging, to: target, videoId: videoId)
                    let destination = exported.destinations.last
                    // The video downloads also without its chat, so it comes last and may fail
                    if let chatName = chatName,
                       let chat = try? IOSYtDlpExporter.copy([chatName], from: staging, to: target, videoId: videoId) {
                        exported.destinations += chat.destinations
                        exported.files += chat.files.map { $0.merging(["chat": true]) { $1 } }
                        exported.sizeBytes += chat.sizeBytes
                        exported.createdDirectories += chat.createdDirectories
                    }
                    DispatchQueue.main.sync {
                        guard self.records[id]?["status"] as? String == "processing" else { return }
                        self.records[id]?["destination"] = destination
                        self.records[id]?["destinations"] = exported.destinations
                        self.records[id]?["files"] = exported.files
                        self.records[id]?["sizeBytes"] = exported.sizeBytes
                        self.records[id]?["percent"] = 100
                        self.records[id]?["status"] = "completed"
                        // Lists the playlist videos that yt-dlp skipped
                        self.records[id]?["errorMessage"] = value["skippedError"] ?? NSNull()
                        completed = true
                        discarded = self.release(id)
                    }
                    if !completed {
                        IOSYtDlpExporter.rollback(exported.destinations, createdDirectories: exported.createdDirectories)
                    }
                } catch { failure = error }
            }
            if !completed {
                DispatchQueue.main.sync {
                    let status = self.records[id]?["status"] as? String
                    if status == "pausing" {
                        self.records[id]?["status"] = "paused"
                    } else if status != "cancelled", status != "queued", let error = failure {
                        self.records[id]?["status"] = "failed"
                        let native = error as NSError
                        if native.domain == "IOSYtDlp" && native.code == 7 {
                            self.records[id]?["errorMessage"] = "DOWNLOAD_EXPORT_FAILED"
                        } else if native.domain == "IOSYtDlp" && [1, 2, 4, 6, 8, 9, 10, 11, 12].contains(native.code) {
                            self.records[id]?["errorMessage"] = "IOS_DOWNLOAD_FAILED"
                        } else {
                            self.records[id]?["errorMessage"] = error.localizedDescription
                        }
                    }
                    discarded = self.release(id)
                }
            }
            if let discarded { try? FileManager.default.removeItem(at: discarded) }
        }
        guard case .success = result, !interrupted else {
            // Without files to export, it doesn't wait for the exports of other downloads.
            DispatchQueue.global(qos: .userInitiated).async(execute: work)
            return
        }
        // Serialize exports so concurrent downloads cannot select the same name.
        let token = UUID()
        waitingExports[id] = token
        exports.async {
            let waited = DispatchQueue.main.sync { () -> Bool in
                guard self.waitingExports[id] == token else { return false }
                self.waitingExports[id] = nil
                return true
            }
            if waited { work() }
        }
    }

    @objc func list(_ call: CAPPluginCall) {
        if onMain({ self.list(call) }) { return }
        // The page can ask for some downloads only, as checking the files of all can take a while.
        let ids = (call.getArray("ids") as? [Int])?.filter { records[$0] != nil } ?? Array(records.keys)
        for id in ids where records[id]?["status"] as? String == "completed" {
            guard let record = records[id], var files = record["files"] as? [[String: Any]] else { continue }
            let imported = record["imported"] as? Bool == true
            let opened = reachFiles(record)
            defer { opened?.release() }
            for index in files.indices {
                files[index]["available"] = opened.map { FileManager.default.fileExists(atPath: $0.urls[index].path) } ?? false
                // The files of an added VOD can move, which their bookmarks follow
                if imported, let path = opened?.urls[index].path {
                    files[index]["path"] = path
                    if index == 0 {
                        records[id]?["destination"] = path
                        records[id]?["destinations"] = [path]
                    }
                }
            }
            records[id]?["files"] = files
            // An added VOD lists only its media
            let counted = imported ? files.filter { $0["chat"] as? Bool != true } : files
            let available = counted.filter { $0["available"] as? Bool == true }.count
            records[id]?["destinationCount"] = counted.count
            records[id]?["availableDestinationCount"] = available
            records[id]?["availability"] = available == counted.count ? "available" : available == 0 ? "missing" : "partial"
        }
        call.resolve(["downloads": ids.sorted().compactMap { sharedRecord($0) }])
    }

    private func control(_ id: Int, _ action: String, _ value: Int = 0) -> Bool {
        guard records[id] != nil else { return false }
        let status = records[id]?["status"] as? String ?? ""
        switch action {
        case "pause", "cancel":
            guard ["queued", "preparing", "downloading", "processing"].contains(status) else { return false }
            let active = running.contains(id)
            if active { try? Data().write(to: controlFile(for: id)) }
            records[id]?["status"] = action == "pause" && active ? "pausing" : action == "pause" ? "paused" : "cancelled"
            if action == "cancel" && !active { try? FileManager.default.removeItem(at: folder(for: id)) }
            if waitingExports.removeValue(forKey: id) != nil { finish(id, result: .failure(CancellationError())) }
        case "resume":
            guard status == "paused" else { return false }
            records[id]?["status"] = "queued"
        case "move":
            guard ["queued", "paused"].contains(status), value == -1 || value == 1 else { return false }
            let peers = queueIDs(with: ["queued", "paused"])
            guard let index = peers.firstIndex(of: id), peers.indices.contains(index + value) else { return false }
            let other = peers[index + value]
            let position = queuePosition(id)
            let otherPosition = queuePosition(other)
            records[id]?["queuePosition"] = otherPosition
            records[other]?["queuePosition"] = position
            publish(other)
        default: return false
        }
        publish(id)
        startNext()
        return true
    }

    @objc func control(_ call: CAPPluginCall) {
        if onMain({ self.control(call) }) { return }
        call.resolve(["ok": control(call.getInt("id") ?? -1, call.getString("action") ?? "", call.getInt("value") ?? 0)])
    }

    @objc func queue(_ call: CAPPluginCall) {
        if onMain({ self.queue(call) }) { return }
        // The renderer sends its current settings, which can arrive before its separate configure call
        if let current = call.getObject("configuration") as? [String: Any] { configuration = current }
        let action = call.getString("action") ?? ""
        for id in records.keys.sorted() {
            let status = records[id]?["status"] as? String ?? ""
            if action == "pause-all" && ["queued", "preparing", "downloading", "processing"].contains(status) { _ = control(id, "pause") }
            if action == "resume-all" && status == "paused" { _ = control(id, "resume") }
            if action == "retry-all" && status == "failed" {
                // A requeued record must not show the video its previous run stopped at.
                for key in Self.currentVideoKeys { records[id]?[key] = nil }
                records[id]?["status"] = "queued"
                publish(id)
            }
        }
        startNext()
        call.resolve(["ok": true])
    }

    @objc func clear(_ call: CAPPluginCall) {
        if onMain({ self.clear(call) }) { return }
        let ids = call.getArray("ids") as? [Int] ?? []
        // One that was retried after the page listed it stays
        let removed = ids.filter {
            !running.contains($0) && ["completed", "failed", "cancelled", "skipped"].contains(records[$0]?["status"] as? String ?? "")
        }
        for id in removed {
            records.removeValue(forKey: id)
            try? FileManager.default.removeItem(at: folder(for: id))
            removeLog(for: id)
        }
        persist()
        notifyListeners("downloadsRemoved", data: ["ids": removed])
        call.resolve(["ok": true])
    }

    @objc func deletePartialFiles(_ call: CAPPluginCall) {
        if onMain({ self.deletePartialFiles(call) }) { return }
        let (discarded, kept) = discardPartialFiles(failed: true)
        DispatchQueue.global(qos: .utility).async {
            var deleted = kept.isEmpty
            for folder in discarded {
                try? FileManager.default.removeItem(at: folder)
                if FileManager.default.fileExists(atPath: folder.path) { deleted = false }
            }
            call.resolve(["ok": deleted])
        }
    }

    /// A new place for partial files that wait for their deletion, which the next start finishes if needed
    private static func discardedFolder(for id: Int, in root: URL) -> URL {
        root.appendingPathComponent("discarded-\(id)-\(UUID().uuidString)", isDirectory: true)
    }

    /// Moves aside the partial files no download can continue from: those of canceled, finished and
    /// removed downloads, and with `failed` also those of failed downloads, whose retry then starts over.
    /// Queued, paused and running downloads keep theirs. Deletes them in the background and returns
    /// where they are now, so a retry that starts meanwhile cannot use them, and those it could
    /// neither move nor delete.
    @discardableResult
    private func discardPartialFiles(failed: Bool) -> (discarded: [URL], kept: [URL]) {
        let root = folder(for: 0).deletingLastPathComponent()
        let manager = FileManager.default
        var discarded: [URL] = []
        var kept: [URL] = []
        let entries: [URL]
        do {
            entries = try manager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
        } catch {
            // A folder that cannot be listed may still hold some.
            return ([], manager.fileExists(atPath: root.path) ? [root] : [])
        }
        for entry in entries {
            let name = entry.lastPathComponent
            if name.hasPrefix("discarded-") { discarded.append(entry); continue }
            guard let id = Int(name), !running.contains(id) else { continue }
            let status = records[id]?["status"] as? String ?? ""
            if ["queued", "preparing", "downloading", "processing", "paused", "pausing"].contains(status) || (status == "failed" && !failed) { continue }
            let target = Self.discardedFolder(for: id, in: root)
            if (try? manager.moveItem(at: entry, to: target)) != nil {
                discarded.append(target)
            } else if (try? manager.removeItem(at: entry)) == nil, manager.fileExists(atPath: entry.path) {
                kept.append(entry)
            }
        }
        if !failed {
            DispatchQueue.global(qos: .utility).async {
                for folder in discarded { try? manager.removeItem(at: folder) }
            }
        }
        return (discarded, kept)
    }

    @objc func remove(_ call: CAPPluginCall) {
        if onMain({ self.remove(call) }) { return }
        let removed = (call.getArray("ids") as? [Int] ?? []).filter { id in
            guard deleteFiles(of: id) else { return false }
            records.removeValue(forKey: id)
            try? FileManager.default.removeItem(at: folder(for: id))
            removeLog(for: id)
            return true
        }
        if !removed.isEmpty {
            persist()
            notifyListeners("downloadsRemoved", data: ["ids": removed])
        }
        call.resolve(["ids": removed])
    }

    /// Returns false when the download can't be removed or one of its files remains
    private func deleteFiles(of id: Int) -> Bool {
        // The files the user added are theirs, so the list only forgets them
        guard let record = records[id], !running.contains(id), record["imported"] as? Bool != true else { return false }
        do {
            let target = try directory(record["folder"] as? String ?? "")
            let accessed = target.startAccessingSecurityScopedResource()
            defer { if accessed { target.stopAccessingSecurityScopedResource() } }
            guard accessed || FileManager.default.isWritableFile(atPath: target.path) else { return false }
            for path in record["destinations"] as? [String] ?? [] where FileManager.default.fileExists(atPath: path) {
                try FileManager.default.removeItem(atPath: path)
            }
            return true
        } catch { return false }
    }

    @objc func share(_ call: CAPPluginCall) {
        if onMain({ self.share(call) }) { return }
        let id = call.getInt("id") ?? -1
        guard let record = records[id], let controller = bridge?.viewController else {
            call.resolve(["ok": false]); return
        }
        guard let opened = reachFiles(record) else { call.resolve(["ok": false]); return }
        // Most apps can't open the chat of a Twitch VOD
        let files = record["files"] as? [[String: Any]] ?? []
        let chats = files.filter { $0["chat"] as? Bool == true }.compactMap { $0["path"] as? String }
        let media = zip(files, opened.urls).filter { $0.0["chat"] as? Bool != true }.map { $0.1.path }
        // An added VOD can have moved, so only what its bookmark finds counts
        let destinations = record["imported"] as? Bool == true ? []
            : record["destinations"] as? [String] ?? [record["destination"] as? String].compactMap { $0 }
        var paths: [String] = []
        for path in media + destinations
        where !paths.contains(path) && !chats.contains(path) && FileManager.default.fileExists(atPath: path) {
            paths.append(path)
        }
        guard !paths.isEmpty else {
            opened.release()
            call.resolve(["ok": false]); return
        }
        let activity = UIActivityViewController(activityItems: paths.map { URL(fileURLWithPath: $0) }, applicationActivities: nil)
        activity.completionWithItemsHandler = { _, _, _, _ in opened.release() }
        // Without a source rectangle, iPad pins the popover to the view's top-left corner.
        if let popover = activity.popoverPresentationController {
            popover.sourceView = controller.view
            popover.sourceRect = CGRect(x: controller.view.bounds.midX, y: controller.view.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        controller.present(activity, animated: true)
        call.resolve(["ok": true])
    }

    @objc func play(_ call: CAPPluginCall) {
        if onMain({ self.play(call) }) { return }
        let id = call.getInt("id") ?? -1
        let requestedPath = call.getString("path") ?? ""
        guard let record = records[id], record["status"] as? String == "completed",
              let files = record["files"] as? [[String: Any]],
              let index = files.firstIndex(where: { entry in
                  guard let path = entry["path"] as? String else { return false }
                  return (requestedPath.isEmpty || requestedPath == path) &&
                      entry["available"] as? Bool != false &&
                      ["mp4", "m4v", "m4a", "mp3", "mov", "aac"].contains(URL(fileURLWithPath: path).pathExtension.lowercased())
              }),
              let controller = bridge?.viewController, controller.presentedViewController == nil,
              let opened = reachFiles(record) else {
            call.resolve(["ok": false]); return
        }
        guard FileManager.default.fileExists(atPath: opened.urls[index].path) else {
            opened.release()
            call.resolve(["ok": false]); return
        }
        let player = IOSScopedPlayerController()
        player.releaseFile = opened.release
        player.player = AVPlayer(url: opened.urls[index])
        controller.present(player, animated: true) { player.player?.play() }
        call.resolve(["ok": true])
    }

    @objc func cache(_ call: CAPPluginCall) {
        call.resolve(IOSYtDlpPlaybackCache.handle(call))
    }

    @objc func fetchRumblePage(_ call: CAPPluginCall) {
        Task {
            do {
                let page = try await RumblePages.shared.fetch(call.getString("url"))
                call.resolve(["status": page.status, "text": page.text, "challenge": page.challenge])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }
    /// Settles once the user passed Cloudflare's check on the page, or closed it.
    @objc func passRumbleChallenge(_ call: CAPPluginCall) {
        if onMain({ self.passRumbleChallenge(call) }) { return }
        guard let url = call.getString("url").flatMap(URL.init(string:)), RumblePages.isRumblePage(url) else {
            call.reject("Not a Rumble page"); return
        }
        guard var controller = bridge?.viewController else { call.reject("No window to show the page in"); return }
        while let presented = controller.presentedViewController { controller = presented }
        let challenge = RumbleChallengeController(url: url) { call.resolve() }
        controller.present(UINavigationController(rootViewController: challenge), animated: true)
    }
}
