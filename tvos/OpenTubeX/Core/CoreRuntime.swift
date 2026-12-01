import Foundation
@preconcurrency import JavaScriptCore
import os

/// Calls the core's API. `AppModel` uses it, so that tests can answer calls in their own order.
protocol CoreInvoking: AnyObject, Sendable {
    /// Called on the main queue for events the core sends, such as sync changes.
    var onEvent: ((String, Data) -> Void)? { get set }
    /// Calls a method of the core's API with JSON-encodable arguments and returns its JSON result.
    func invoke<Arguments: Encodable>(_ method: String, _ arguments: Arguments) async throws -> Data
}

extension CoreInvoking {
    func invoke(_ method: String) async throws -> Data {
        try await invoke(method, [String: String]())
    }

    /// Calls a method and decodes its result.
    func invoke<Result: Decodable>(_ method: String, as type: Result.Type) async throws -> Result {
        try await invoke(method, [String: String](), as: type)
    }

    /// Calls a method and decodes its result.
    func invoke<Arguments: Encodable, Result: Decodable>(_ method: String, _ arguments: Arguments, as type: Result.Type) async throws -> Result {
        let data = try await invoke(method, arguments)
        return try JSONDecoder().decode(Result.self, from: data)
    }
}

/// Runs the shared OpenTubeX core, the app's YouTube, library and sync code built
/// from `src/tvos/core.js`, in a JSContext on its own queue.
///
/// tvOS has no WebKit, so the app draws its interface natively and asks the core
/// for everything else through `invoke(_:_:)`. The context starts with only
/// the ECMAScript built-ins; `NativeHost` adds the functions that
/// `src/tvos/runtime/native.js` documents, and the core builds the web platform
/// APIs it needs on top of them.
final class CoreRuntime: CoreInvoking, @unchecked Sendable {
    struct CoreError: LocalizedError {
        let message: String
        let code: String?
        var errorDescription: String? { message }
    }

    static let shared = CoreRuntime()

    /// Every use of the context happens on this queue.
    let queue = DispatchQueue(label: "org.opentubex.core", qos: .userInitiated)
    private var context: JSContext?
    private var host: NativeHost?
    private var core: JSValue?
    private var starting: Task<Void, Error>?
    private let startLock = NSLock()
    private let logger = Logger(subsystem: "org.opentubex.tv", category: "core")
    var onEvent: ((String, Data) -> Void)?

    /// Loads the core once. Later calls wait for the first.
    func start() async throws {
        // Concurrent callers join the first load instead of starting a second core.
        let task = startLock.withLock {
            if let starting { return starting }
            let task = Task { try await load() }
            starting = task
            return task
        }
        do {
            try await task.value
        } catch {
            // A failed start can be retried.
            startLock.withLock { if starting == task { starting = nil } }
            throw error
        }
    }

    private func load() async throws {
        guard let url = Bundle.main.url(forResource: "core", withExtension: "js"),
              let script = try? String(contentsOf: url, encoding: .utf8) else {
            throw CoreError(message: "The app is missing its core script", code: nil)
        }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            queue.async {
                guard let context = JSContext() else {
                    continuation.resume(throwing: CoreError(message: "Unable to create a JavaScript context", code: nil))
                    return
                }
                context.name = "OpenTubeX core"
                var failure: String?
                context.exceptionHandler = { [logger = self.logger] _, exception in
                    let message = exception?.toString() ?? "Unknown error"
                    let stack = exception?.objectForKeyedSubscript("stack")?.toString() ?? ""
                    logger.error("Uncaught exception: \(message, privacy: .public)\n\(stack, privacy: .public)")
                    failure = failure ?? message
                }
                do {
                    let host = try NativeHost(context: context, queue: self.queue, plugins: NativePlugins.all(runtime: self))
                    self.host = host
                    context.setObject(host.object, forKeyedSubscript: "__opentubexNative" as NSString)
                    context.evaluateScript(script, withSourceURL: url)
                    if let failure { throw CoreError(message: failure, code: nil) }
                    guard let core = context.objectForKeyedSubscript("OpenTubeXCore"), core.isObject else {
                        throw CoreError(message: "The core script did not start", code: nil)
                    }
                    let events: @convention(block) (String, String) -> Void = { [weak self] name, json in
                        let data = Data(json.utf8)
                        DispatchQueue.main.async { self?.onEvent?(name, data) }
                    }
                    core.setObject(events, forKeyedSubscript: "emit" as NSString)
                    self.context = context
                    self.core = core
                    continuation.resume()
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    func invoke<Arguments: Encodable>(_ method: String, _ arguments: Arguments) async throws -> Data {
        try await start()
        let json = String(decoding: try JSONEncoder().encode(arguments), as: UTF8.self)
        return try await withCheckedThrowingContinuation { continuation in
            queue.async {
                guard let core = self.core, let invoke = core.objectForKeyedSubscript("invoke"), invoke.isObject else {
                    continuation.resume(throwing: CoreError(message: "The core is not running", code: nil))
                    return
                }
                let callback: @convention(block) (JSValue, JSValue) -> Void = { error, result in
                    if !error.isNull && !error.isUndefined {
                        let details = (try? JSONSerialization.jsonObject(with: Data(error.toString().utf8))) as? [String: Any]
                        continuation.resume(throwing: CoreError(message: details?["message"] as? String ?? error.toString(),
                                                                code: details?["code"] as? String))
                    } else {
                        continuation.resume(returning: Data((result.isString ? result.toString() : "null").utf8))
                    }
                }
                invoke.call(withArguments: [method, json, JSValue(object: callback, in: core.context) as Any])
            }
        }
    }

}
