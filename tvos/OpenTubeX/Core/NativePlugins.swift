import Foundation
import UIKit

/// A plugin error with Capacitor's code, such as `UNIMPLEMENTED`, which shared code checks.
struct PluginError: LocalizedError {
    let message: String
    var code: String?
    var errorDescription: String? { message }
}

/// The tvOS counterparts of the iOS app's Capacitor plugins that the core calls
/// through `registerPlugin` (see `src/tvos/stubs/capacitor-core.js`). Methods
/// get the call's options and return a JSON-serializable result.
protocol NativePlugin: AnyObject {
    func call(_ method: String, _ options: [String: Any]) async throws -> Any?
}

enum NativePlugins {
    static func all(runtime: CoreRuntime) -> [String: NativePlugin] {
        [
            "IOSHttp": HttpPlugin(),
            "LibraryDatabase": LibraryDatabasePlugin(),
            "SecretStorage": SecretStoragePlugin(),
            "Device": DevicePlugin(),
        ]
    }

    static func unimplemented(_ plugin: String, _ method: String) -> PluginError {
        PluginError(message: "\(plugin).\(method) is not implemented on tvOS", code: "UNIMPLEMENTED")
    }
}

/// The iOS app's `IOSHttp`: API requests outside the core's fetch, used by
/// `src/renderer/helpers/api/capacitor-http.js`, which handles redirects itself.
final class HttpPlugin: NSObject, NativePlugin, URLSessionTaskDelegate, @unchecked Sendable {
    private var tasks: [String: URLSessionTask] = [:]
    /// Requests aborted before they started, as the plugin runs each call in its own task.
    private var aborted: Set<String> = []
    private let lock = NSLock()
    // Kept for the plugin's lifetime, so that requests reuse their connections.
    private lazy var followingSession = Self.makeStatelessSession(delegate: nil)
    private lazy var noRedirectsSession = Self.makeStatelessSession(delegate: self)

    /// Stateless like the other apps: no cookies or cache, so YouTube never
    /// recognizes a returning visitor and serves it preroll ads.
    private static func makeStatelessSession(delegate: URLSessionDelegate?) -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        return URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    }

    func call(_ method: String, _ options: [String: Any]) async throws -> Any? {
        switch method {
        case "request": return try await request(options)
        case "abort":
            if let id = options["requestId"] as? String {
                lock.withLock {
                    if let task = tasks.removeValue(forKey: id) { task.cancel() } else { aborted.insert(id) }
                }
            }
            return nil
        default: throw NativePlugins.unimplemented("IOSHttp", method)
        }
    }

    private func request(_ options: [String: Any]) async throws -> Any? {
        // The task, and an abort that came before the request started, end with the request.
        let requestId = options["requestId"] as? String
        defer { if let requestId { lock.withLock { tasks[requestId] = nil; _ = aborted.remove(requestId) } } }
        guard let id = requestId, !id.isEmpty,
              let raw = options["url"] as? String, let url = URL(string: raw),
              ["https", "http"].contains(url.scheme?.lowercased()), url.host != nil else {
            throw PluginError(message: "Invalid API request")
        }
        var request = URLRequest(url: url, timeoutInterval: ((options["connectTimeout"] as? Double) ?? 30_000) / 1000)
        request.httpMethod = options["method"] as? String ?? "GET"
        request.httpShouldHandleCookies = false
        for (name, value) in options["headers"] as? [String: Any] ?? [:] {
            request.setValue("\(value)", forHTTPHeaderField: name)
        }
        if let body = options["data"] as? String { request.httpBody = Data(body.utf8) }
        let session = lock.withLock { options["disableRedirects"] as? Bool == true ? noRedirectsSession : followingSession }
        let (data, response): (Data, URLResponse) = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                let task = session.dataTask(with: request) { data, response, error in
                    if let error {
                        let message = isConnectionFailure(error) ? "Failed to fetch: \(error.localizedDescription)" : error.localizedDescription
                        continuation.resume(throwing: PluginError(message: message, code: (error as NSError).domain))
                    } else if let data, let response {
                        continuation.resume(returning: (data, response))
                    } else {
                        continuation.resume(throwing: PluginError(message: "Missing HTTP response"))
                    }
                }
                let start = lock.withLock {
                    guard !aborted.contains(id) else { return false }
                    tasks[id] = task
                    return true
                }
                // A cancelled task finishes with URLError.cancelled, like an abort after it started.
                if start { task.resume() } else { task.cancel() }
            }
        } onCancel: {
            lock.withLock { tasks[id] }?.cancel()
        }
        guard let response = response as? HTTPURLResponse else { throw PluginError(message: "Missing HTTP response") }
        var headers: [String: String] = [:]
        for (key, value) in response.allHeaderFields {
            if let key = key as? String { headers[key] = "\(value)" }
        }
        let responseType = options["responseType"] as? String
        let body: String = responseType == "arraybuffer" || responseType == "blob"
            ? data.base64EncodedString()
            : String(decoding: data, as: UTF8.self)
        return [
            "status": response.statusCode,
            "headers": headers,
            "url": response.url?.absoluteString ?? raw,
            "data": body,
        ] as [String: Any]
    }

    // Redirects come back as responses, which capacitor-http.js checks and follows.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// The iOS app's `LibraryDatabase`: the library's SQLite datastores, with the iOS class.
final class LibraryDatabasePlugin: NativePlugin, @unchecked Sendable {
    // One queue runs every statement in order.
    private let queue = DispatchQueue(label: "org.opentubex.library-database")
    private var databases: [String: LibraryDatabase] = [:]

    private func database(_ name: String?) throws -> LibraryDatabase {
        guard let name else { throw PluginError(message: "Missing library name") }
        if let database = databases[name] { return database }
        let database = try LibraryDatabase(directory: try LibraryDatabase.directory(), name: name)
        databases[name] = database
        return database
    }

    func call(_ method: String, _ options: [String: Any]) async throws -> Any? {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                do {
                    let name = options["name"] as? String
                    switch method {
                    case "execute":
                        guard let statements = options["statements"] as? [Any] else { throw PluginError(message: "Missing statements") }
                        let results = try self.database(name).execute(statements, transaction: options["transaction"] as? Bool ?? false)
                        continuation.resume(returning: ["results": results])
                    case "drop":
                        try self.database(name).drop()
                        if let name { self.databases.removeValue(forKey: name) }
                        continuation.resume(returning: nil)
                    default:
                        throw NativePlugins.unimplemented("LibraryDatabase", method)
                    }
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }
}

/// The iOS app's `SecretStorage`: passwords and tokens encrypted with a Keychain key, with the iOS code.
final class SecretStoragePlugin: NativePlugin {
    func call(_ method: String, _ options: [String: Any]) async throws -> Any? {
        guard let values = options["values"] as? [String] else { throw PluginError(message: "Invalid values") }
        switch method {
        case "encrypt":
            return ["values": try values.map(SecretStorage.encrypt)]
        case "decrypt":
            // Null for each value this device cannot decrypt.
            let results: [Any] = try values.map { value -> Any in try SecretStorage.decrypt(value) ?? NSNull() }
            return ["values": results]
        default:
            throw NativePlugins.unimplemented("SecretStorage", method)
        }
    }
}

/// Capacitor's `Device`: the name and system of this Apple TV, which sync shows in the account's device list.
final class DevicePlugin: NativePlugin {
    func call(_ method: String, _ options: [String: Any]) async throws -> Any? {
        switch method {
        case "getInfo":
            return await MainActor.run {
                let device = UIDevice.current
                return [
                    "name": device.name,
                    "model": device.model,
                    "platform": "tvos",
                    "operatingSystem": "tvos",
                    "osVersion": device.systemVersion,
                    "manufacturer": "Apple",
                    "isVirtual": ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"] != nil,
                ] as [String: Any]
            }
        default:
            throw NativePlugins.unimplemented("Device", method)
        }
    }
}
