import Capacitor
import UIKit

/// Hands the actions the share extension queued to the renderer, which runs them.
@objc(IOSSharePlugin)
public class IOSSharePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IOSSharePlugin"
    public let jsName = "IOSShare"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pendingActions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "completeAction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configureActions", returnType: CAPPluginReturnPromise),
    ]
    static let queuedEvent = "shareActionsQueued"
    private let queue = DispatchQueue(label: "org.opentubex.share-actions")

    override public func load() {
        // The extension queues actions while the app is in the background, and
        // opens the app for some of them.
        NotificationCenter.default.addObserver(self, selector: #selector(becameActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc private func becameActive() {
        queue.async {
            guard !ShareActionStore.pending().isEmpty else { return }
            self.notifyListeners(Self.queuedEvent, data: [:])
        }
    }

    @objc func pendingActions(_ call: CAPPluginCall) {
        queue.async {
            let actions = ShareActionStore.pending().map { entry -> [String: Any] in
                ["id": entry.id, "action": entry.action, "text": entry.text, "scope": entry.scope ?? NSNull()]
            }
            call.resolve(["actions": actions])
        }
    }

    @objc func completeAction(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else {
            call.reject("An action ID is required")
            return
        }
        queue.async {
            ShareActionStore.remove(id: id)
            call.resolve()
        }
    }

    @objc func configureActions(_ call: CAPPluginCall) {
        let name = call.getString("playlistName")
        let downloads = call.getBool("downloads") ?? false
        let scope = call.getString("scope")
        queue.async {
            // Without the playlists loaded, the app sends no name, which keeps the last one.
            let configuration = ShareMenuConfiguration(playlistName: name ?? ShareActionStore.configuration()?.playlistName ?? "",
                                                       downloads: downloads, scope: scope)
            do {
                try ShareActionStore.save(configuration)
                call.resolve()
            } catch {
                call.reject("Unable to configure the share extension", nil, error)
            }
        }
    }
}
