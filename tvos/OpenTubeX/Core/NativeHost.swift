import CommonCrypto
import CryptoKit
import Foundation
@preconcurrency import JavaScriptCore
import os

/// The functions the core's JSContext gets as `__opentubexNative`, documented in
/// `src/tvos/runtime/native.js`. `_scripts/tvos/harness.mjs` provides the same
/// functions with Node.js for tests. Every function runs on the core's queue,
/// and every callback is called there.
final class NativeHost: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let object: JSValue
    private let context: JSContext
    private let queue: DispatchQueue
    private let plugins: [String: NativePlugin]
    private let files: CoreFiles
    private var timers: [Int: DispatchWorkItem] = [:]
    private var nextTimer = 1
    private var requests: [Int: URLSessionTask] = [:]
    /// The `redirect` mode of each request, by task.
    private var redirectModes: [Int: String] = [:]
    private let logger = Logger(subsystem: "org.opentubex.tv", category: "core")
    private lazy var session: URLSession = {
        // Like the other apps' API requests: no cookies or cache, so YouTube never
        // recognizes a returning visitor, and every response comes from the network.
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }()

    init(context: JSContext, queue: DispatchQueue, plugins: [String: NativePlugin]) throws {
        self.context = context
        self.queue = queue
        self.plugins = plugins
        files = try CoreFiles()
        object = JSValue(newObjectIn: context)
        super.init()
        install()
    }

    // MARK: Typed arrays

    func bytes(_ data: Data) -> JSValue {
        let count = data.count
        let pointer = UnsafeMutableRawPointer.allocate(byteCount: max(count, 1), alignment: 16)
        data.copyBytes(to: pointer.assumingMemoryBound(to: UInt8.self), count: count)
        var exception: JSValueRef?
        let value = JSObjectMakeTypedArrayWithBytesNoCopy(context.jsGlobalContextRef, kJSTypedArrayTypeUint8Array, pointer, count,
                                                          { bytes, _ in bytes?.deallocate() }, nil, &exception)
        return JSValue(jsValueRef: value, in: context)
    }

    /// The bytes of a Uint8Array, or nil for null, undefined and other values.
    func data(_ value: JSValue?) -> Data? {
        guard let value, value.isObject else { return nil }
        let ref = context.jsGlobalContextRef
        guard JSValueGetTypedArrayType(ref, value.jsValueRef, nil) != kJSTypedArrayTypeNone,
              let object = JSValueToObject(ref, value.jsValueRef, nil) else { return nil }
        let length = JSObjectGetTypedArrayByteLength(ref, object, nil)
        // The pointer is the start of the backing buffer, which the array may start into.
        // It stays valid only until the next JavaScriptCore call, so the offset comes first.
        let offset = JSObjectGetTypedArrayByteOffset(ref, object, nil)
        guard length > 0, let pointer = JSObjectGetTypedArrayBytesPtr(ref, object, nil) else { return Data() }
        return Data(bytes: pointer.advanced(by: offset), count: length)
    }

    private func set(_ name: String, _ function: Any) {
        object.setObject(function, forKeyedSubscript: name as NSString)
    }

    private func error(_ message: String) -> JSValue {
        JSValue(newErrorFromMessage: message, in: context)
    }

    private func throwError(_ message: String) {
        context.exception = error(message)
    }

    // MARK: Functions

    private func install() {
        let languages = Locale.preferredLanguages.isEmpty ? ["en-US"] : Locale.preferredLanguages
        object.setObject(languages, forKeyedSubscript: "languages" as NSString)
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        object.setObject("OpenTubeX/\(version) tvOS", forKeyedSubscript: "userAgent" as NSString)
        object.setObject("AppleTV", forKeyedSubscript: "platform" as NSString)

        let request: @convention(block) (JSValue, JSValue, JSValue) -> Void = { [weak self] request, body, callback in
            self?.request(request, body: body, callback: callback)
        }
        set("request", request)
        let cancelRequest: @convention(block) (Int) -> Void = { [weak self] id in
            self?.redirectModes.removeValue(forKey: id)
            self?.requests.removeValue(forKey: id)?.cancel()
        }
        set("cancelRequest", cancelRequest)

        let setTimer: @convention(block) (Double, JSValue) -> Int = { [weak self] milliseconds, callback in
            guard let self else { return 0 }
            let id = nextTimer
            nextTimer += 1
            let item = DispatchWorkItem { [weak self] in
                guard self?.timers.removeValue(forKey: id) != nil else { return }
                callback.call(withArguments: [])
            }
            timers[id] = item
            queue.asyncAfter(deadline: .now() + .milliseconds(Int(max(0, milliseconds))), execute: item)
            return id
        }
        set("setTimer", setTimer)
        let clearTimer: @convention(block) (Int) -> Void = { [weak self] id in
            self?.timers.removeValue(forKey: id)?.cancel()
        }
        set("clearTimer", clearTimer)

        let randomBytes: @convention(block) (Int) -> JSValue = { [weak self] length in
            guard let self else { return JSValue() }
            var data = Data(count: max(0, length))
            let status = data.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, length, $0.baseAddress!) }
            if status != errSecSuccess { throwError("Unable to generate random bytes") }
            return bytes(data)
        }
        set("randomBytes", randomBytes)

        let log: @convention(block) (String, String) -> Void = { [logger] level, message in
            switch level {
            case "error": logger.error("\(message, privacy: .public)")
            case "warn": logger.warning("\(message, privacy: .public)")
            case "debug": logger.debug("\(message, privacy: .public)")
            default: logger.info("\(message, privacy: .public)")
            }
        }
        set("log", log)

        let encodeUtf8: @convention(block) (String) -> JSValue = { [weak self] text in
            self?.bytes(Data(text.utf8)) ?? JSValue()
        }
        set("encodeUtf8", encodeUtf8)
        let decodeUtf8: @convention(block) (JSValue, Bool) -> String = { [weak self] value, fatal in
            guard let self else { return "" }
            let input = data(value) ?? Data()
            if fatal, String(data: input, encoding: .utf8) == nil {
                throwError("The encoded data was not valid utf-8")
                return ""
            }
            return String(decoding: input, as: UTF8.self)
        }
        set("decodeUtf8", decodeUtf8)

        let digest: @convention(block) (String, JSValue) -> JSValue = { [weak self] algorithm, value in
            guard let self else { return JSValue() }
            let input = data(value) ?? Data()
            switch algorithm {
            case "SHA-1": return bytes(Data(Insecure.SHA1.hash(data: input)))
            case "SHA-256": return bytes(Data(SHA256.hash(data: input)))
            case "SHA-384": return bytes(Data(SHA384.hash(data: input)))
            case "SHA-512": return bytes(Data(SHA512.hash(data: input)))
            default:
                throwError("Unsupported hash \(algorithm)")
                return JSValue(undefinedIn: context)
            }
        }
        set("digest", digest)

        let hmac: @convention(block) (String, JSValue, JSValue) -> JSValue = { [weak self] hash, keyValue, value in
            guard let self else { return JSValue() }
            let key = SymmetricKey(data: data(keyValue) ?? Data())
            let input = data(value) ?? Data()
            switch hash {
            case "SHA-1": return bytes(Data(HMAC<Insecure.SHA1>.authenticationCode(for: input, using: key)))
            case "SHA-256": return bytes(Data(HMAC<SHA256>.authenticationCode(for: input, using: key)))
            case "SHA-384": return bytes(Data(HMAC<SHA384>.authenticationCode(for: input, using: key)))
            case "SHA-512": return bytes(Data(HMAC<SHA512>.authenticationCode(for: input, using: key)))
            default:
                throwError("Unsupported hash \(hash)")
                return JSValue(undefinedIn: context)
            }
        }
        set("hmac", hmac)

        let pbkdf2: @convention(block) (String, JSValue, JSValue, Int, Int, JSValue) -> Void = { [weak self] hash, passwordValue, saltValue, iterations, bits, callback in
            guard let self else { return }
            let password = data(passwordValue) ?? Data()
            let salt = data(saltValue) ?? Data()
            let algorithm: CCPseudoRandomAlgorithm? = switch hash {
            case "SHA-1": CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA1)
            case "SHA-256": CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256)
            case "SHA-384": CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA384)
            case "SHA-512": CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA512)
            default: nil
            }
            // CommonCrypto takes the count as UInt32, and the key length in whole bytes.
            guard let rounds = UInt32(exactly: iterations), rounds > 0, bits > 0, bits % 8 == 0 else {
                queue.async { callback.call(withArguments: ["Invalid PBKDF2 parameters", NSNull()]) }
                return
            }
            // Hundreds of thousands of iterations take a moment, so they run off the core's queue.
            DispatchQueue.global(qos: .userInitiated).async {
                var derived = Data(count: bits / 8)
                let status: Int32 = algorithm.map { algorithm in
                    derived.withUnsafeMutableBytes { output in
                        password.withUnsafeBytes { passwordBytes in
                            salt.withUnsafeBytes { saltBytes in
                                CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),
                                                     passwordBytes.baseAddress?.assumingMemoryBound(to: CChar.self), password.count,
                                                     saltBytes.baseAddress?.assumingMemoryBound(to: UInt8.self), salt.count,
                                                     algorithm, rounds,
                                                     output.baseAddress?.assumingMemoryBound(to: UInt8.self), bits / 8)
                            }
                        }
                    }
                } ?? -1
                self.queue.async {
                    if status == kCCSuccess {
                        callback.call(withArguments: [NSNull(), self.bytes(derived)])
                    } else {
                        callback.call(withArguments: ["PBKDF2 failed", NSNull()])
                    }
                }
            }
        }
        set("pbkdf2", pbkdf2)

        let aesGcm: @convention(block) (Bool, JSValue, JSValue, JSValue, JSValue, Int) -> JSValue = { [weak self] encrypt, keyValue, ivValue, value, additionalValue, tagBits in
            guard let self else { return JSValue() }
            do {
                guard tagBits == 128 else { throw CryptoKitError.incorrectParameterSize }
                let key = SymmetricKey(data: data(keyValue) ?? Data())
                let nonce = try AES.GCM.Nonce(data: data(ivValue) ?? Data())
                let input = data(value) ?? Data()
                let additional = data(additionalValue) ?? Data()
                if encrypt {
                    let box = try AES.GCM.seal(input, using: key, nonce: nonce, authenticating: additional)
                    return bytes(box.ciphertext + box.tag)
                }
                guard input.count >= 16 else { throw CryptoKitError.authenticationFailure }
                let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: input.dropLast(16), tag: input.suffix(16))
                return bytes(try AES.GCM.open(box, using: key, authenticating: additional))
            } catch {
                throwError("AES-GCM failed")
                return JSValue(undefinedIn: context)
            }
        }
        set("aesGcm", aesGcm)

        let transformCompression: @convention(block) (String, Bool, JSValue) -> JSValue = { [weak self] format, compress, value in
            guard let self else { return JSValue() }
            do {
                let input = data(value) ?? Data()
                return bytes(try compress ? Zlib.compress(input, format: format) : Zlib.decompress(input, format: format))
            } catch {
                throwError("\(error)")
                return JSValue(undefinedIn: context)
            }
        }
        set("transformCompression", transformCompression)

        let readFile: @convention(block) (String) -> Any = { [weak self] name in
            guard let self else { return NSNull() }
            do {
                return try files.read(name) ?? NSNull()
            } catch {
                throwError("\(error)")
                return NSNull()
            }
        }
        set("readFile", readFile)
        let writeFile: @convention(block) (String, String) -> Void = { [weak self] name, contents in
            do { try self?.files.write(name, contents) } catch { self?.throwError("\(error)") }
        }
        set("writeFile", writeFile)
        let appendFile: @convention(block) (String, String) -> Void = { [weak self] name, contents in
            do { try self?.files.append(name, contents) } catch { self?.throwError("\(error)") }
        }
        set("appendFile", appendFile)
        let removeFile: @convention(block) (String) -> Void = { [weak self] name in
            do { try self?.files.remove(name) } catch { self?.throwError("\(error)") }
        }
        set("removeFile", removeFile)
        let fileExists: @convention(block) (String) -> Bool = { [weak self] name in
            (try? self?.files.read(name)) != nil
        }
        set("fileExists", fileExists)
        let readResource: @convention(block) (String) -> Any = { path in
            // Only files inside the app's static folder, such as locales/de.json
            guard let base = Bundle.main.resourceURL?.appendingPathComponent("static", isDirectory: true),
                  !path.split(separator: "/").contains(".."), !path.hasPrefix("/") else { return NSNull() }
            let url = base.appendingPathComponent(path).standardizedFileURL
            guard url.path.hasPrefix(base.standardizedFileURL.path + "/") else { return NSNull() }
            return (try? String(contentsOf: url, encoding: .utf8)) ?? NSNull()
        }
        set("readResource", readResource)

        let evaluateIsolated: @convention(block) (String) -> Any = { [weak self] code in
            guard let self else { return NSNull() }
            // A new virtual machine shares nothing with the core: no host functions or app data.
            guard let isolated = JSContext(virtualMachine: JSVirtualMachine()) else {
                throwError("Unable to create a JavaScript context")
                return NSNull()
            }
            var failure: String?
            isolated.exceptionHandler = { _, exception in failure = exception?.toString() }
            let result = isolated.evaluateScript(code)
            if let failure {
                throwError(failure)
                return NSNull()
            }
            guard let result, !result.isUndefined else { return "undefined" }
            let json = isolated.objectForKeyedSubscript("JSON")?.invokeMethod("stringify", withArguments: [result])
            return json?.isString == true ? json!.toString()! : "undefined"
        }
        set("evaluateIsolated", evaluateIsolated)

        let callPlugin: @convention(block) (String, String, String, JSValue) -> Void = { [weak self] name, method, options, callback in
            self?.callPlugin(name, method: method, options: options, callback: callback)
        }
        set("callPlugin", callPlugin)
        let hasPlugin: @convention(block) (String) -> Bool = { [weak self] name in
            self?.plugins[name] != nil
        }
        set("hasPlugin", hasPlugin)
    }

    // MARK: Plugins

    private func callPlugin(_ name: String, method: String, options: String, callback: JSValue) {
        guard let plugin = plugins[name] else {
            callback.call(withArguments: [Self.errorJSON("\(name) is not implemented on tvOS", code: "UNIMPLEMENTED"), NSNull()])
            return
        }
        let arguments = (try? JSONSerialization.jsonObject(with: Data(options.utf8))) as? [String: Any] ?? [:]
        Task {
            let outcome: Result<Any?, Error>
            do {
                outcome = .success(try await plugin.call(method, arguments))
            } catch {
                outcome = .failure(error)
            }
            queue.async {
                switch outcome {
                case .success(let value):
                    let json = value.flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.fragmentsAllowed]) }
                    callback.call(withArguments: [NSNull(), json.map { String(decoding: $0, as: UTF8.self) } ?? NSNull()])
                case .failure(let error):
                    let code = (error as? PluginError)?.code
                    callback.call(withArguments: [Self.errorJSON(error.localizedDescription, code: code), NSNull()])
                }
            }
        }
    }

    private static func errorJSON(_ message: String, code: String?) -> String {
        var object: [String: Any] = ["message": message]
        if let code { object["code"] = code }
        let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: HTTP

    private func request(_ request: JSValue, body: JSValue, callback: JSValue) {
        guard let id = request.objectForKeyedSubscript("id")?.toNumber()?.intValue,
              let raw = request.objectForKeyedSubscript("url")?.toString(), let url = URL(string: raw),
              ["https", "http"].contains(url.scheme?.lowercased()) else {
            callback.call(withArguments: ["Invalid request", NSNull(), NSNull()])
            return
        }
        var urlRequest = URLRequest(url: url)
        urlRequest.httpMethod = request.objectForKeyedSubscript("method")?.toString() ?? "GET"
        urlRequest.httpShouldHandleCookies = false
        for pair in request.objectForKeyedSubscript("headers")?.toArray() ?? [] {
            guard let pair = pair as? [Any], pair.count == 2, let name = pair[0] as? String, let value = pair[1] as? String else { continue }
            urlRequest.addValue(value, forHTTPHeaderField: name)
        }
        urlRequest.httpBody = data(body)
        let task = session.dataTask(with: urlRequest) { [weak self] data, response, error in
            guard let self else { return }
            queue.async {
                guard self.requests.removeValue(forKey: id) != nil else { return }
                self.redirectModes.removeValue(forKey: id)
                if let error {
                    let message = isConnectionFailure(error) ? "Failed to fetch: \(error.localizedDescription)" : error.localizedDescription
                    callback.call(withArguments: [message, NSNull(), NSNull()])
                    return
                }
                guard let response = response as? HTTPURLResponse else {
                    callback.call(withArguments: ["Missing HTTP response", NSNull(), NSNull()])
                    return
                }
                let headers = response.allHeaderFields.compactMap { key, value -> [String]? in
                    guard let key = key as? String else { return nil }
                    return [key.lowercased(), "\(value)"]
                }
                let head: [String: Any] = [
                    "status": response.statusCode,
                    "statusText": HTTPURLResponse.localizedString(forStatusCode: response.statusCode),
                    "url": response.url?.absoluteString ?? raw,
                    "redirected": response.url != nil && response.url != url,
                    "headers": headers,
                ]
                callback.call(withArguments: [NSNull(), head, self.bytes(data ?? Data())])
            }
        }
        task.taskDescription = String(id)
        requests[id] = task
        redirectModes[id] = request.objectForKeyedSubscript("redirect")?.toString() ?? "follow"
        task.resume()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        queue.async {
            let mode = task.taskDescription.flatMap(Int.init).flatMap { self.redirectModes[$0] } ?? "follow"
            switch mode {
            // The response then is the redirect itself, which fetch's `manual` mode returns.
            case "manual": completionHandler(nil)
            case "error":
                completionHandler(nil)
                task.cancel()
            default: completionHandler(request)
            }
        }
    }
}

/// Whether a request failed to reach its server, so retrying after reconnecting can succeed.
func isConnectionFailure(_ error: Error) -> Bool {
    let codes: Set<URLError.Code> = [
        .timedOut, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .networkConnectionLost,
        .notConnectedToInternet, .internationalRoamingOff, .callIsActive, .dataNotAllowed,
    ]
    return (error as? URLError).map { codes.contains($0.code) } ?? false
}

/// The core's own files, such as its localStorage, in Caches.
/// tvOS denies writes to Application Support on physical Apple TVs, and may purge Caches under storage pressure.
final class CoreFiles {
    let directory: URL

    init() throws {
        directory = try FileManager.default
            .url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("Core", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    private func url(_ name: String) throws -> URL {
        guard name.range(of: "^[A-Za-z0-9_.-]+$", options: .regularExpression) != nil, !name.hasPrefix(".") else {
            throw CoreRuntime.CoreError(message: "Invalid file name", code: nil)
        }
        return directory.appendingPathComponent(name)
    }

    func read(_ name: String) throws -> String? {
        let url = try url(name)
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        return try String(contentsOf: url, encoding: .utf8)
    }

    func write(_ name: String, _ contents: String) throws {
        try Data(contents.utf8).write(to: url(name), options: .atomic)
    }

    func append(_ name: String, _ contents: String) throws {
        let url = try url(name)
        guard FileManager.default.fileExists(atPath: url.path) else { return try write(name, contents) }
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: Data(contents.utf8))
    }

    func remove(_ name: String) throws {
        let url = try url(name)
        if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
    }
}
