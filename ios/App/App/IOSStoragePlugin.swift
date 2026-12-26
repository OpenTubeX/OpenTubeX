import Capacitor
import UniformTypeIdentifiers
import UserNotifications
import WebKit
import WidgetKit

@objc(IOSStoragePlugin)
public class IOSStoragePlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    public let identifier = "IOSStoragePlugin"
    public let jsName = "IOSStorage"
    public let pluginMethods: [CAPPluginMethod] = ["saveFile", "chooseDirectory", "getUsage", "clearCache", "factoryReset"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private var pending: CAPPluginCall?
    private var temporary: URL?

    @objc func chooseDirectory(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pending == nil else { call.reject("A file picker is already open"); return }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            self.present(picker, call: call)
        }
    }

    @objc func saveFile(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pending == nil else { call.reject("A file picker is already open"); return }
            guard let name = call.getString("fileName"), !name.isEmpty,
                  name == (name as NSString).lastPathComponent, name != ".", name != "..",
                  let base64 = call.getString("data"), let data = Data(base64Encoded: base64) else {
                call.reject("Invalid file")
                return
            }
            do {
                if let reference = call.getString("directory"), !reference.isEmpty {
                    guard let object = try JSONSerialization.jsonObject(with: Data(reference.utf8)) as? [String: String],
                          let bookmark = object["bookmark"], let bytes = Data(base64Encoded: bookmark) else { throw URLError(.noPermissionsToReadFile) }
                    var stale = false
                    let directory = try URL(resolvingBookmarkData: bytes, options: [], bookmarkDataIsStale: &stale)
                    let accessed = directory.startAccessingSecurityScopedResource()
                    defer { if accessed { directory.stopAccessingSecurityScopedResource() } }
                    guard accessed || FileManager.default.isWritableFile(atPath: directory.path) else {
                        throw URLError(.noPermissionsToReadFile)
                    }
                    try Self.writeNewFile(data, named: name, in: directory)
                    call.resolve(["saved": true])
                    return
                }
                let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                self.temporary = directory
                let file = directory.appendingPathComponent(name)
                try data.write(to: file, options: .atomic)
                self.present(UIDocumentPickerViewController(forExporting: [file], asCopy: true), call: call)
            } catch {
                self.cleanup()
                call.reject(error.localizedDescription)
            }
        }
    }

    /// Writes a file beside those that share its name, as screenshots taken within
    /// the same second do by default. Numbers them like src/main/writeNewFile.js.
    private static func writeNewFile(_ data: Data, named name: String, in directory: URL) throws {
        let stem = (name as NSString).deletingPathExtension
        let pathExtension = (name as NSString).pathExtension
        // Moved to its name once complete, so an interrupted save leaves no partial file there
        let partial = directory.appendingPathComponent(".\(UUID().uuidString).partial")
        defer { try? FileManager.default.removeItem(at: partial) }
        try data.write(to: partial)
        for suffix in 0...999 {
            let fileName = suffix == 0 ? name : "\(stem) (\(suffix))" + (pathExtension.isEmpty ? "" : ".\(pathExtension)")
            do {
                try FileManager.default.moveItem(at: partial, to: directory.appendingPathComponent(fileName))
                return
            } catch CocoaError.fileWriteFileExists {
                continue
            }
        }
        throw CocoaError(.fileWriteFileExists)
    }

    private func present(_ picker: UIDocumentPickerViewController, call: CAPPluginCall) {
        guard let controller = bridge?.viewController else { cleanup(); call.reject("No active window"); return }
        guard controller.presentedViewController == nil else {
            cleanup()
            call.reject("Another dialog is already open")
            return
        }
        pending = call
        picker.delegate = self
        picker.presentationController?.delegate = self
        picker.allowsMultipleSelection = false
        controller.present(picker, animated: true)
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pending else { return }
        defer { cleanup() }
        if temporary != nil { call.resolve(["saved": true]); return }
        guard let url = urls.first else { call.reject("Folder access was denied"); return }
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        guard accessed || FileManager.default.isWritableFile(atPath: url.path) else {
            call.reject("Folder access was denied")
            return
        }
        do {
            let bookmark = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
            let reference = try JSONSerialization.data(withJSONObject: ["name": url.lastPathComponent, "bookmark": bookmark.base64EncodedString()])
            call.resolve(["path": String(decoding: reference, as: UTF8.self)])
        }
        catch { call.reject(error.localizedDescription) }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pending?.resolve(temporary == nil ? ["path": NSNull()] : ["saved": false])
        cleanup()
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        pending?.resolve(temporary == nil ? ["path": NSNull()] : ["saved": false])
        cleanup()
    }

    private func cleanup() {
        if let temporary = temporary { try? FileManager.default.removeItem(at: temporary) }
        temporary = nil
        pending = nil
    }

    @objc func getUsage(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .utility).async {
            let manager = FileManager.default
            func bytes(_ directory: URL?) -> Int64 {
                guard let directory = directory, let files = manager.enumerator(at: directory, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey], options: []) else { return 0 }
                return files.compactMap { $0 as? URL }.reduce(0) { total, url in
                    let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
                    return total + (values?.isRegularFile == true ? Int64(values?.fileSize ?? 0) : 0)
                }
            }
            let cache = bytes(manager.urls(for: .cachesDirectory, in: .userDomainMask).first)
            let libraryDirectory = manager.urls(for: .libraryDirectory, in: .userDomainMask).first
            let library = bytes(libraryDirectory)
            let documents = bytes(manager.urls(for: .documentDirectory, in: .userDomainMask).first)
            // Parts of the app data that Storage settings shows on their own
            let staging = manager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
                .appendingPathComponent("yt-dlp-downloads", isDirectory: true)
            var libraryFiles: [String: Int] = [:]
            if let directory = try? LibraryDatabase.directory(),
               let files = try? manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey]) {
                for file in files {
                    let values = try? file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
                    if values?.isRegularFile == true { libraryFiles[file.lastPathComponent] = values?.fileSize ?? 0 }
                }
            }
            call.resolve(["appDataBytes": max(0, library - cache),
                          // The app's folder in Files, where downloads go by default
                          "appFolderBytes": documents,
                          "cacheBytes": cache,
                          "unfinishedDownloadBytes": bytes(staging),
                          // Python and yt-dlp ship inside the app rather than its data.
                          "downloadToolsBytes": 0,
                          "webViewDataBytes": bytes(libraryDirectory?.appendingPathComponent("WebKit", isDirectory: true)),
                          "libraryFiles": libraryFiles])
        }
    }

    @objc func clearCache(_ call: CAPPluginCall) {
        IOSYtDlpPlaybackCache.clear()
        DispatchQueue.main.async {
            // Deliberately exclude IndexedDB, localStorage and cookies.
            WKWebsiteDataStore.default().removeData(ofTypes: [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache], modifiedSince: .distantPast) {
                call.resolve(["cleared": true])
            }
        }
    }

    /// Ends the app, so the call never settles.
    @objc func factoryReset(_ call: CAPPluginCall) {
        DispatchQueue.main.async { FactoryReset.start() }
    }
}

/// Deletes all app data except the app's folder in Files, which holds finished
/// downloads. iOS cannot restart an app, so a reset ends it.
enum FactoryReset {
    private static let pendingKey = "factoryResetPending"

    static func start() {
        // Only here, as the share extension can queue new actions until the next
        // launch, and first, as that launch does not finish it.
        empty(ShareActionStore.directory)
        // Until the next launch, so that it finishes an interrupted reset.
        UserDefaults.standard.set(true, forKey: pendingKey)
        // WebKit has its data open in processes of its own.
        WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {
            erase()
            UserDefaults.standard.set(true, forKey: pendingKey)
            UserDefaults.standard.synchronize()
            WidgetCenter.shared.reloadAllTimelines()
            exit(0)
        }
    }

    /// Deletes what the app still wrote while the reset ended it. Runs before
    /// anything opens the app's data.
    static func finishIfPending() {
        if UserDefaults.standard.bool(forKey: pendingKey) { erase() }
    }

    /// Keeps the folder itself, which belongs to iOS or is excluded from backups.
    private static func empty(_ directory: URL?) {
        guard let directory else { return }
        for entry in (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? [] {
            try? FileManager.default.removeItem(at: entry)
        }
    }

    private static func erase() {
        let manager = FileManager.default
        let library = manager.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        for name in ["Application Support", "Caches", "Cookies", "HTTPStorages", "WebKit"] {
            empty(library.appendingPathComponent(name, isDirectory: true))
        }
        empty(manager.temporaryDirectory)
        empty(HomeWidgetStore.directory)
        if let file = ShareActionStore.earlierConfigurationFile { try? manager.removeItem(at: file) }
        if let identifier = Bundle.main.bundleIdentifier { UserDefaults.standard.removePersistentDomain(forName: identifier) }
        SecretStorage.deleteKey()
        UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        UIApplication.shared.shortcutItems = nil
    }
}

@objc(ScreenshotPlugin)
public class ScreenshotPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScreenshotPlugin"
    public let jsName = "Screenshot"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise)]
    @objc func take(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let view = self.bridge?.webView else { call.reject("No active page"); return }
            let configuration = WKSnapshotConfiguration()
            let top = max(0, min(1, call.getDouble("top") ?? 0))
            let height = max(0.01, min(1 - top, call.getDouble("cropHeight") ?? 1))
            configuration.rect = CGRect(x: 0, y: view.bounds.height * top, width: view.bounds.width, height: view.bounds.height * height)
            configuration.snapshotWidth = NSNumber(value: max(1, min(640, call.getInt("width") ?? 480)))
            view.takeSnapshot(with: configuration) { image, error in
                guard let data = image?.jpegData(compressionQuality: 0.7) else { call.reject(error?.localizedDescription ?? "Snapshot unavailable"); return }
                call.resolve(["dataUrl": "data:image/jpeg;base64," + data.base64EncodedString()])
            }
        }
    }
}
