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
            "LibraryDatabase": LibraryDatabasePlugin(),
            "SecretStorage": SecretStoragePlugin(),
            "Device": DevicePlugin(),
        ]
    }

    static func unimplemented(_ plugin: String, _ method: String) -> PluginError {
        PluginError(message: "\(plugin).\(method) is not implemented on tvOS", code: "UNIMPLEMENTED")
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
