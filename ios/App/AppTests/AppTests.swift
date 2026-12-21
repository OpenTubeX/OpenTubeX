import XCTest
import Capacitor
import AVFoundation
import WebKit
import MediaPlayer
import Network
import AVKit
import OSLog
@testable import App

@MainActor
final class AppTests: XCTestCase {
    func makeLoopbackListener(port: NWEndpoint.Port = .any) throws -> NWListener {
        let parameters = NWParameters.tcp
        // Fixture servers must not wait for the runner's external network interfaces.
        parameters.requiredInterfaceType = .loopback
        return try NWListener(using: parameters, on: port)
    }

    func startLoopbackListener(_ listener: NWListener) async throws {
        let ready = expectation(description: "Loopback server ready")
        var finished = false
        listener.stateUpdateHandler = { state in
            guard !finished else { return }
            switch state {
            case .ready, .failed:
                finished = true
                ready.fulfill()
            case .waiting(let error) where error == .posix(.EADDRINUSE):
                finished = true
                ready.fulfill()
            default: break
            }
        }
        // Deliver startup state on the same queue as the test's state inspection.
        listener.start(queue: .main)
        defer { listener.stateUpdateHandler = nil }
        await fulfillment(of: [ready], timeout: 30)
        switch listener.state {
        case .ready:
            guard let port = listener.port, port.rawValue != 0 else {
                listener.cancel()
                throw URLError(.cannotConnectToHost)
            }
        case .failed(let error), .waiting(let error):
            listener.cancel()
            throw error
        default:
            listener.cancel()
            throw URLError(.timedOut)
        }
    }

    func testSecretStorageEncryptsWithTheKeychainKeyAndRejectsOtherValues() throws {
        let encrypted = try SecretStorage.encrypt("token ä中")
        XCTAssertFalse(encrypted.contains("token"))
        XCTAssertNotEqual(encrypted, try SecretStorage.encrypt("token ä中"), "Each value gets its own nonce")
        XCTAssertEqual(try SecretStorage.decrypt(encrypted), "token ä中")

        var tampered = try XCTUnwrap(Data(base64Encoded: encrypted))
        tampered[tampered.count - 1] ^= 1
        XCTAssertNil(try SecretStorage.decrypt(tampered.base64EncodedString()))
        // Like a value restored from another device, encrypted with its key.
        XCTAssertNil(try SecretStorage.decrypt(Data(count: 40).base64EncodedString()))
        XCTAssertNil(try SecretStorage.decrypt("not base64!"))
    }

    func testLoopbackStartupRejectsOccupiedPort() async throws {
        let listener = try makeLoopbackListener()
        listener.newConnectionHandler = { $0.cancel() }
        defer { listener.cancel() }
        try await startLoopbackListener(listener)
        let occupied = try makeLoopbackListener(port: XCTUnwrap(listener.port))
        occupied.newConnectionHandler = { $0.cancel() }
        defer { occupied.cancel() }
        do {
            try await startLoopbackListener(occupied)
            XCTFail("An unready fixture must fail startup instead of requesting port zero")
        } catch let error as NWError {
            XCTAssertEqual(error, .posix(.EADDRINUSE))
        }
        let recovered = try await loopbackServer { _, connection in
            connection.send(content: Data("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".utf8),
                            completion: .contentProcessed { _ in connection.cancel() })
        }
        defer { recovered.cancel() }
        let port = try XCTUnwrap(recovered.port).rawValue
        let (data, response) = try await URLSession.shared.data(from: XCTUnwrap(URL(string: "http://127.0.0.1:\(port)/recover")))
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        XCTAssertEqual(data, Data("ok".utf8))
    }

    func loopbackServer(accepted: (() -> Void)? = nil,
                        _ handle: @escaping (String, NWConnection) -> Void) async throws -> NWListener {
        let listener = try makeLoopbackListener()
        listener.newConnectionHandler = { connection in
            accepted?()
            connection.start(queue: .global())
            func receive(_ buffered: Data) {
                connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { data, _, complete, error in
                    let request = buffered + (data ?? Data())
                    if let header = String(data: request, encoding: .utf8), header.contains("\r\n\r\n") {
                        let parts = header.components(separatedBy: "\r\n\r\n")
                        let length = parts[0].components(separatedBy: "\r\n").first(where: { $0.lowercased().hasPrefix("content-length:") })
                            .flatMap { Int($0.components(separatedBy: ":").last!.trimmingCharacters(in: .whitespaces)) } ?? 0
                        if request.count < parts[0].utf8.count + 4 + length && request.count <= 16384 {
                            receive(request)
                            return
                        }
                        handle(header, connection)
                    } else if complete || error != nil || request.count > 16384 { connection.cancel() }
                    else { receive(request) }
                }
            }
            receive(Data())
        }
        try await startLoopbackListener(listener)
        return listener
    }

    func testPlaybackAudioSessionConfiguration() throws {
        let session = AVAudioSession.sharedInstance()
        let category = session.category
        let mode = session.mode
        let options = session.categoryOptions
        defer { try? session.setCategory(category, mode: mode, options: options) }
        try session.setCategory(.ambient)

        OpenTubeXViewController().capacitorDidLoad()

        XCTAssertEqual(session.category, .playback)
        XCTAssertEqual(session.mode, .moviePlayback)
        XCTAssertFalse(session.categoryOptions.contains(.allowAirPlay),
                       "Explicit allowAirPlay is valid only with playAndRecord; playback supports AirPlay by default")
    }

    func testTabletTabAccessibility() async throws {
        try await openApplication()
        let role = try await evaluate("document.querySelector('.capacitorTabletTabs')?.getAttribute('role')") as? String
        XCTAssertEqual(role, "group")
        let active = try await evaluate("document.querySelectorAll('.capacitorTabletTabTarget[aria-pressed=true]').length") as? Int
        XCTAssertEqual(active, 1)
        let named = try await evaluate("Array.from(document.querySelectorAll('.capacitorTabletTabTarget, .capacitorTabletTabClose')).every(el=>el.getAttribute('aria-label')?.trim())") as? Bool
        XCTAssertEqual(named, true)
    }

    func testBackgroundPreparationEvent() async throws {
        try await openApplication()
        _ = try await evaluate("""
            window.iosPreparedForBackground = false;
            window.addEventListener('opentubex:prepare-background', () => {
                window.iosPreparedForBackground = true;
            }, { once: true });
            window.iosSceneEvents = [];
            for (const name of ['opentubex:enter-background', 'opentubex:enter-foreground']) {
                window.addEventListener(name, () => window.iosSceneEvents.push(name), { once: true });
            }
            """)
        let scene = try XCTUnwrap(webView.window?.windowScene)
        let delegate = try XCTUnwrap(scene.delegate as? SceneDelegate)
        delegate.sceneWillResignActive(scene)
        try await wait("window.iosPreparedForBackground === true")
        // Only these switch playback to audio, unlike overlays that merely resign activity.
        delegate.sceneDidEnterBackground(scene)
        delegate.sceneWillEnterForeground(scene)
        try await wait("iosSceneEvents.join() === 'opentubex:enter-background,opentubex:enter-foreground'")
    }

    var webView: WKWebView {
        get throws {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let controller = scenes.flatMap(\.windows).compactMap { $0.rootViewController as? OpenTubeXViewController }.first
            return try XCTUnwrap(controller?.webView)
        }
    }

    /// The app window's root controller. A full-screen presentation, such as the
    /// native player's, takes the web view out of its window, so `webView.window`
    /// cannot find it meanwhile.
    var rootController: UIViewController {
        get throws {
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
            return try XCTUnwrap(windows.first { $0.rootViewController is OpenTubeXViewController }?.rootViewController)
        }
    }

    func evaluate(_ script: String) async throws -> Any? {
        try await webView.evaluatePageScript(script)
    }

    func wait(_ script: String, in view: WKWebView? = nil, timeout: TimeInterval = 60) async throws {
        let target = try view ?? webView
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if (try? await target.evaluatePageScript(script, timeout: 10)) as? Bool == true { return }
            try await Task.sleep(nanoseconds: 500_000_000)
        }
        let text = try? await target.evaluatePageScript("document.body.innerText", timeout: 10)
        let messages = try? await target.evaluatePageScript("JSON.stringify(window.iosTestMessages)", timeout: 10)
        let media = try? await target.evaluatePageScript("JSON.stringify(Array.from(document.querySelectorAll('video')).map(video => ({time: video.currentTime, paused: video.paused, seeking: video.seeking, ready: video.readyState, rate: video.playbackRate, buffered: Array.from({length: video.buffered.length}, (_, i) => [video.buffered.start(i), video.buffered.end(i)]), width: video.getBoundingClientRect().width, error: video.error?.message, held: video === window.iosSustainedPlayer})))", timeout: 10)
        if let screenshot = try? await target.takeSnapshot(configuration: nil) {
            let attachment = XCTAttachment(image: screenshot)
            attachment.name = "iOS failure"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        // Set up by tracePlayback(). The message gets the latest entries, the
        // attachment all of them.
        var playback = ""
        if let report = try? await target.evaluatePageScript("window.iosPlaybackReport?.(Infinity) ?? null", timeout: 10) as? String {
            let attachment = XCTAttachment(string: report)
            attachment.name = "Playback trace"
            attachment.lifetime = .keepAlways
            add(attachment)
            let latest = try? await target.evaluatePageScript("window.iosPlaybackReport(40)", timeout: 10) as? String
            playback = "\nPlayback: \(latest ?? report)"
        }
        XCTFail("Timed out: \(script)\nPage: \(String(describing: text))\nConsole: \(String(describing: messages))\nMedia: \(String(describing: media))\(playback)")
        throw URLError(.timedOut)
    }

    /// Records the page's media element events, SABR responses, and HTTP and
    /// PO token native calls, so a playback wait that times out
    /// reports where playback stopped (see `wait`). It only observes them, so
    /// playback runs as without it. Starts a new trace on each call.
    func tracePlayback() async throws {
        _ = try await evaluate("""
            window.iosPlaybackTrace = { start: Date.now(), events: [], requests: [] };
            if (!window.iosPlaybackTraceInstalled) {
                window.iosPlaybackTraceInstalled = true;
                const ids = new WeakMap();
                let nextId = 0;
                const since = time => Math.round(time - iosPlaybackTrace.start);
                const record = (list, entry) => {
                    const entries = iosPlaybackTrace[list];
                    entries.push(entry);
                    if (entries.length > 500) entries.splice(0, entries.length - 500);
                };
                const bufferedEnd = video => {
                    const ranges = Array.from({ length: video.buffered.length }, (_, i) => [video.buffered.start(i), video.buffered.end(i)]);
                    const current = ranges.find(([start, end]) => start <= video.currentTime && video.currentTime <= end);
                    return current ? +current[1].toFixed(2) : ranges.map(([start, end]) => `${start.toFixed(1)}-${end.toFixed(1)}`).join(' ') || null;
                };
                // Media events don't bubble, but the document sees them while capturing.
                for (const type of ['loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'play', 'playing', 'waiting', 'stalled', 'seeking', 'seeked', 'pause', 'ratechange', 'emptied', 'abort', 'error', 'ended']) {
                    document.addEventListener(type, event => {
                        const video = event.target;
                        if (!(video instanceof HTMLMediaElement)) return;
                        if (!ids.has(video)) ids.set(video, ++nextId);
                        record('events', { t: since(Date.now()), video: ids.get(video), type, time: +video.currentTime.toFixed(2), ready: video.readyState, bufferedTo: bufferedEnd(video), rate: video.playbackRate, connected: video.isConnected, error: video.error?.message });
                    }, true);
                }
                // HTTP and PO token native calls and SABR responses, with host and
                // path only, as googlevideo queries carry the requesting IP
                // address. Pending ones show where loading stopped. Shaka's own
                // media requests keep the original fetch, so the proxy's tunnel
                // report in CI covers them.
                const pending = new Map();
                let nextCall = 0;
                const track = (call, promise) => {
                    const id = ++nextCall;
                    const start = Date.now();
                    pending.set(id, { ...call, start });
                    const settle = error => {
                        pending.delete(id);
                        record('requests', { t: since(start), ...call, ms: Date.now() - start, error });
                    };
                    promise.then(() => settle(), error => settle(String(error?.message ?? error)));
                };
                const nativePromise = Capacitor.nativePromise;
                Capacitor.nativePromise = function (plugin, method, options) {
                    const promise = nativePromise.apply(this, arguments);
                    if (plugin === 'CapacitorHttp' || plugin === 'PoToken') {
                        let url;
                        try { const parsed = new URL(options?.url); url = parsed.host + parsed.pathname.slice(0, 48); } catch {}
                        track({ call: `${plugin}.${method}`, url }, promise);
                    }
                    return promise;
                };
                const fetch = window.fetch;
                window.fetch = function (input) {
                    const promise = fetch.apply(this, arguments);
                    const url = typeof input === 'string' ? input : input?.url ?? '';
                    const scheme = url.match(/\\/_opentubex_(sabr|media)\\//)?.[0];
                    if (scheme) {
                        track({ call: 'fetch', url: scheme }, promise.then(response => {
                            if (!response.ok) throw new Error(`HTTP ${response.status}`);
                        }));
                    }
                    return promise;
                };
                window.iosPlaybackReport = limit => {
                    const watches = [];
                    const find = vnode => {
                        if (!vnode) return;
                        const component = vnode.component;
                        if (component?.type?.name === 'Watch') {
                            const watch = component.proxy;
                            watches.push({ videoId: watch.videoId, shown: (watch.$el?.getBoundingClientRect?.().width ?? 0) > 0, isLoading: watch.isLoading, errorMessage: watch.errorMessage, activeFormat: watch.activeFormat, videoLoadGeneration: watch.videoLoadGeneration, sabrReloads: watch.sabrErrorRecoveryAttempts, sabrReloadsForVideo: watch.sabrErrorRecoveriesForCurrentVideo, fallbackTarget: watch.playbackEngineFallbackTarget, ytDlpStreamsPending: watch.ytDlpStreamsPending, legacyFormats: watch.legacyFormats?.length });
                        }
                        if (component?.subTree) find(component.subTree);
                        if (Array.isArray(vnode.children)) vnode.children.forEach(find);
                    };
                    try { find(document.querySelector('#app').__vue_app__._container._vnode); } catch (error) { watches.push({ error: String(error) }); }
                    return JSON.stringify({
                        started: new Date(iosPlaybackTrace.start).toISOString(),
                        now: since(Date.now()),
                        // Set when YouTube reported a session pending attestation, among other reasons
                        directPlayerFallback: sessionStorage.getItem('directPlayerFallback'),
                        online: navigator.onLine,
                        watches,
                        events: iosPlaybackTrace.events.slice(-limit),
                        requests: iosPlaybackTrace.requests.slice(-limit),
                        pending: Array.from(pending.values(), ({ start, ...call }) => ({ ...call, t: since(start), ageMs: Date.now() - start }))
                    });
                };
            }
            true
            """)
    }

    @nonobjc func waitForNative(timeout: TimeInterval = 60, state: (() async -> String)? = nil,
                                _ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() {
            guard Date() < deadline else {
                let detail = await state?() ?? ""
                XCTFail("Native state did not reach the expected state" + (detail.isEmpty ? "" : "\n" + detail))
                throw URLError(.timedOut)
            }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
    }

    func dismiss(_ controller: UIViewController) async throws {
        // UIKit ignores dismissal while the presentation transition is still running.
        try await waitForNative { !controller.isBeingPresented && controller.transitionCoordinator == nil }
        controller.dismiss(animated: false)
        try await waitForNative { controller.presentingViewController == nil && !controller.isBeingDismissed }
    }

    override func tearDown() async throws {
        // A presentation left behind would block the next tests' presentations.
        if let controller = try? rootController,
           let presented = controller.presentedViewController {
            let attachment = XCTAttachment(string: "\(type(of: presented))")
            attachment.name = "Dismissed presentation"
            attachment.lifetime = .keepAlways
            add(attachment)
            if let picker = presented as? UIDocumentPickerViewController {
                picker.delegate?.documentPickerWasCancelled?(picker)
            }
            try await dismiss(presented)
        }
        try await super.tearDown()
    }

    func testApplicationReadinessWaitsForNavigationBeforePollingVue() async throws {
        let view = WKWebView()
        let trace = NavigationTrace(view)
        let listener = try await loopbackServer(accepted: { trace.record("server accepted a connection") }) { _, connection in
            trace.record("server received the request")
            DispatchQueue.global().asyncAfter(deadline: .now() + 1) {
                let html = "<div id='app'></div><script>document.querySelector('#app').__vue_app__ = {};</script>"
                let body = Data(html.utf8)
                let header = "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
                connection.send(content: Data(header.utf8) + body, completion: .contentProcessed { error in
                    trace.record("server sent the response, error: \(String(describing: error))")
                    connection.cancel()
                })
            }
        }
        defer { listener.cancel() }
        trace.context = { [weak listener] in "Fixture server: \(listener.map { "\($0.state)" } ?? "released")" }
        trace.record("load")
        view.load(URLRequest(url: try XCTUnwrap(URL(string: "http://127.0.0.1:\(try XCTUnwrap(listener.port).rawValue)/"))))
        try await waitForApplication(in: view, timeout: 0.2, trace: trace)
    }

    func waitForApplication(in view: WKWebView, timeout: TimeInterval = 60, trace: NavigationTrace? = nil) async throws {
        // Cold navigation must finish before the Vue readiness deadline starts.
        try await waitForNative(timeout: 120, state: { await self.navigationState(of: view, trace: trace) }) { !view.isLoading }
        try await wait("!!document.querySelector('#app')?.__vue_app__", in: view, timeout: timeout)
    }

    /// Describes a navigation that did not finish. It runs only after the deadline,
    /// so probing the page cannot change the timing under test.
    func navigationState(of view: WKWebView, trace: NavigationTrace?) async -> String {
        let page: String
        do {
            page = try await view.evaluatePageScript("document.readyState + ' ' + location.href", timeout: 10) as? String ?? "nil"
        } catch {
            page = "no answer: \(error.localizedDescription)"
        }
        // 0 while WebKit is still launching the web content process.
        let process = view.responds(to: NSSelectorFromString("_webProcessIdentifier"))
            ? String(describing: view.value(forKey: "_webProcessIdentifier") ?? "nil") : "unknown"
        var state = "isLoading: \(view.isLoading), progress: \(view.estimatedProgress), URL: \(view.url?.absoluteString ?? "nil"), "
            + "in a window: \(view.window != nil), web process: \(process)\nPage: \(page)"
        if let context = trace?.context { state += "\n" + context() }
        if let trace { state += "\nEvents (seconds after the test created the view):\n" + trace.events.joined(separator: "\n") }
        let attachment = XCTAttachment(string: state)
        attachment.name = "Navigation state"
        attachment.lifetime = .keepAlways
        add(attachment)
        if let trace { attachWebKitLog(since: trace.start) }
        return state
    }

    /// Attaches this process's WebKit and RunningBoard log from 10 seconds before
    /// `start`. WebKit logs process launches, throttling and suspension, and each
    /// load's steps here, and forwards the web content processes' messages too.
    func attachWebKitLog(since start: Date) {
        let log: String
        do {
            let store = try OSLogStore(scope: .currentProcessIdentifier)
            let from = start.addingTimeInterval(-10)
            let subsystems = NSPredicate(format: "subsystem IN %@", ["com.apple.WebKit", "com.apple.runningboard"])
            // The position is only a hint, so the date filter bounds the log.
            log = try store.getEntries(at: store.position(date: from), matching: subsystems)
                .compactMap { $0 as? OSLogEntryLog }
                .filter { $0.date >= from }
                .map { String(format: "%.3f ", $0.date.timeIntervalSince(start)) + "[\($0.subsystem):\($0.category)] \($0.composedMessage)" }
                .joined(separator: "\n")
        } catch {
            log = "Log unavailable: \(error)"
        }
        let attachment = XCTAttachment(string: "Seconds after the test created the view:\n" + log)
        attachment.name = "WebKit log"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func openApplication() async throws {
        try await waitForApplication(in: webView)
        _ = try await evaluate("window.testStore = document.querySelector('#app').__vue_app__.config.globalProperties.$store; window.testRouter = document.querySelector('#app').__vue_app__.config.globalProperties.$router; true")
        // The page outlives each test, so failures report only this test's console messages.
        _ = try await evaluate("window.iosTestMessages = []; if (!window.iosTestConsoleCaptured) { window.iosTestConsoleCaptured = true; for (const level of ['warn', 'error']) { const original = console[level]; console[level] = (...args) => { iosTestMessages.push(args.map(value => { try { return value instanceof Error ? String(value.stack || value) : typeof value === 'string' ? value : JSON.stringify(value) } catch { return String(value) } }).join(' ')); original(...args); }; } } true")
        try await wait("!!document.querySelector('#app .app')")
        let platform = try await evaluate("Capacitor.getPlatform()") as? String
        XCTAssertEqual(platform, "ios")
        let plugin = try await evaluate("Capacitor.isPluginAvailable('PoToken') && Capacitor.isPluginAvailable('SabrHttp') && Capacitor.isPluginAvailable('IOSStorage') && Capacitor.isPluginAvailable('YtDlp')") as? Bool
        XCTAssertEqual(plugin, true)
        // Dismiss the first-run tutorial through its real controls if present.
        // The audience is decided before .app renders, but the overlay loads asynchronously.
        try await wait("localStorage.getItem('opentubex.tutorial.audience') !== 'new' || !!document.querySelector('.tutorialSkip button')", timeout: 15)
        _ = try await evaluate("document.querySelector('.tutorialSkip button')?.click(); true")
        try await wait("!document.querySelector('.tutorialOverlay')", timeout: 15)
    }

    func testApplicationOffline() async throws {
        try await openApplication()
        let ytDlpAvailable = try await webView.callPageScript("return (await Capacitor.Plugins.YtDlp.info()).ytDlp.available") as? Bool
        XCTAssertEqual(ytDlpAvailable, true)
        _ = try await webView.callPageScript("await testStore.dispatch('updateRememberHistory', false)")
        _ = try await evaluate("testRouter.push('/subscriptions'); localStorage.setItem('ios-test-persistence', 'retained'); true")
        let cleared = try await webView.callPageScript("return (await Capacitor.Plugins.IOSStorage.clearCache()).cleared") as? Bool
        XCTAssertEqual(cleared, true)
        _ = try await evaluate("window.iosTestReloadMarker = true")
        try webView.reload()
        try await wait("window.iosTestReloadMarker !== true")
        try await openApplication()
        let persisted = try await evaluate("localStorage.getItem('ios-test-persistence')") as? String
        XCTAssertEqual(persisted, "retained")
        try await wait("testStore.getters.getRememberHistory === false")
        _ = try await webView.callPageScript("await testStore.dispatch('updateRememberHistory', true)")
        _ = try await evaluate("localStorage.removeItem('ios-test-persistence'); true")
        let attachment = XCTAttachment(image: try await webView.takeSnapshot(configuration: nil))
        attachment.name = "iOS subscriptions"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testPlayerSandbox() async throws {
        try await openApplication()
        let result = try await webView.callPageScript("""
        const worker = new Worker('/player-script-worker.js');
        try {
            return await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Worker timed out')), 15000);
                worker.onmessage = ({ data }) => { clearTimeout(timer); resolve(data); };
                worker.onerror = error => { clearTimeout(timer); reject(new Error(error.message)); };
                worker.postMessage({ id: 1, code: 'return 42' });
            });
        } finally { worker.terminate(); }
        """) as? [String: Any]
        XCTAssertEqual(result?["result"] as? Int, 42)
    }

    func testHomeWidgetsUseTheAppGroupTheirProfileGrants() throws {
        let profile = Data("""
        \u{30}\u{82}<?xml version="1.0" encoding="UTF-8"?>
        <plist version="1.0"><dict><key>Entitlements</key><dict>
        <key>com.apple.security.application-groups</key>
        <array><string>group.org.opentubex.app.ABCDE12345</string></array>
        </dict></dict></plist>\u{a0}\u{82}
        """.utf8)
        let groups = HomeWidgetStore.provisionedAppGroups(profile)
        XCTAssertEqual(groups, ["group.org.opentubex.app.ABCDE12345"])
        XCTAssertEqual(HomeWidgetStore.appGroup("group.org.opentubex.app", provisioned: groups), "group.org.opentubex.app.ABCDE12345")
        XCTAssertEqual(HomeWidgetStore.appGroup("group.org.opentubex.app.nightly", provisioned: groups), "group.org.opentubex.app.nightly")
        XCTAssertEqual(HomeWidgetStore.appGroup("group.org.opentubex.app",
                                                provisioned: ["group.org.opentubex.app.nightly", "group.org.opentubex.app"]),
                       "group.org.opentubex.app")
        XCTAssertEqual(HomeWidgetStore.appGroup("group.org.opentubex.app", provisioned: HomeWidgetStore.provisionedAppGroups(nil)),
                       "group.org.opentubex.app")
    }

    func testShareExtensionQueuesActionsInOrderUntilTheAppCompletesThem() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        XCTAssertEqual(ShareActionStore.pending(in: directory), [])
        // Actions shared at the same time, or while the clock went back, keep their order.
        for action in ["queue", "favorites", "playlist"] {
            try ShareActionStore.append(action: action, text: "https://youtu.be/jNQXAC9IVRw", scope: "separate-profile", in: directory, time: 5)
        }
        try ShareActionStore.append(action: "open", text: "A title https://youtu.be/jNQXAC9IVRw", scope: nil, in: directory, time: 1)
        // The extension can queue before the app opens after an update and marks the queue itself.
        XCTAssertEqual(try directory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertThrowsError(try ShareActionStore.append(action: "delete", text: "https://youtu.be/jNQXAC9IVRw", scope: nil, in: directory))
        XCTAssertThrowsError(try ShareActionStore.append(action: "queue", text: "", scope: nil, in: directory))
        // An entry another version wrote, or a partial one, must not block the queue.
        try Data("{".utf8).write(to: directory.appendingPathComponent("0-corrupt.json"))
        var pending = ShareActionStore.pending(in: directory)
        XCTAssertEqual(pending.map(\.action), ["queue", "favorites", "playlist", "open"])
        // They run in the data of the profile the app showed when they were shared.
        XCTAssertEqual(pending.map(\.scope), ["separate-profile", "separate-profile", "separate-profile", nil])
        for entry in pending[1...2] { ShareActionStore.remove(id: entry.id, in: directory) }
        pending = ShareActionStore.pending(in: directory)
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.appendingPathComponent("0-corrupt.json").path))
        ShareActionStore.remove(id: pending[0].id, in: directory)
        XCTAssertEqual(ShareActionStore.pending(in: directory), [pending[1]])
        // IDs are UUIDs, so a renderer cannot remove other files.
        ShareActionStore.remove(id: "*", in: directory)
        XCTAssertEqual(ShareActionStore.pending(in: directory).count, 1)
    }

    func testHomeWidgetsValidateDownloadsAndWatchTime() {
        XCTAssertNil(HomeWidgetDownload(json: ["id": -1, "title": "Invalid"]))
        let download = HomeWidgetDownload(json: ["id": 7, "title": "Download", "thumbnail": "http://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg"])
        XCTAssertEqual(download?.id, 7)
        XCTAssertEqual(download?.thumbnail, "", "Thumbnails require HTTPS")
        XCTAssertEqual(HomeWidgetStore.parseWatchTime(["2026-03-03": 90, "../../files": 10, "2026-03-02": -5, "2026-03-01": "x"]),
                       ["2026-03-03": 90])
    }

    func testHomeWidgetsCacheContinueWatchingAndOpenTheirLinks() async throws {
        try await openApplication()
        XCTAssertNotNil(HomeWidgetStore.directory, "The app and its widgets must share an App Group")
        _ = try await evaluate("testStore.dispatch('updateHistory', { videoId: 'jNQXAC9IVRw', title: 'Me at the zoo', author: 'jawed', lengthSeconds: 19, watchProgress: 7.5, timeWatched: Date.now(), isWatched: false, type: 'video' }); true")
        var deadline = Date().addingTimeInterval(15)
        // History can already hold this video, so wait for the new progress too.
        while HomeWidgetStore.videos().first.map({ $0.videoId != "jNQXAC9IVRw" || $0.watchProgress != 7 }) ?? true && Date() < deadline {
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        let video = try XCTUnwrap(HomeWidgetStore.videos().first)
        XCTAssertEqual(video.videoId, "jNQXAC9IVRw")
        XCTAssertEqual(video.title, "Me at the zoo")
        XCTAssertEqual(video.author, "jawed")
        XCTAssertEqual(video.watchProgress, 7)
        XCTAssertEqual(video.lengthSeconds, 19)
        XCTAssertTrue(video.thumbnail.hasSuffix("/vi/jNQXAC9IVRw/mqdefault.jpg"), video.thumbnail)

        for (page, path) in [("subscriptions", "/subscriptions"), ("watch-later", "/playlist/watchLater")] {
            let opened = await UIApplication.shared.open(try XCTUnwrap(URL(string: "opentubex://open/\(page)")))
            XCTAssertTrue(opened)
            try await wait("testRouter.currentRoute.value.path === '\(path)'")
        }
        _ = await UIApplication.shared.open(try XCTUnwrap(URL(string: "opentubex://open/search")))
        try await wait("document.activeElement?.closest('.searchInput') != null")
        _ = await UIApplication.shared.open(try XCTUnwrap(URL(string: "opentubex://https://www.youtube.com/watch?v=jNQXAC9IVRw&t=7s")))
        try await wait("testRouter.currentRoute.value.path === '/watch/jNQXAC9IVRw' && testRouter.currentRoute.value.query.timestamp == 7")

        // The watch page saves its video to history, so leave it first.
        _ = try await evaluate("testRouter.push('/subscriptions'); true")
        try await wait("testRouter.currentRoute.value.path === '/subscriptions'")
        _ = try await evaluate("testStore.dispatch('removeFromHistory', 'jNQXAC9IVRw'); true")
        deadline = Date().addingTimeInterval(15)
        while HomeWidgetStore.videos().contains(where: { $0.videoId == "jNQXAC9IVRw" }) && Date() < deadline {
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        XCTAssertFalse(HomeWidgetStore.videos().contains(where: { $0.videoId == "jNQXAC9IVRw" }))
    }

    func testCustomURLRouting() async throws {
        try await openApplication()
        _ = try await evaluate("testRouter.push('/subscriptions'); true")
        try await wait("testRouter.currentRoute.value.path === '/subscriptions'")
        let url = try XCTUnwrap(URL(string: "opentubex://https://www.youtube.com/feed/history"))
        let opened = await UIApplication.shared.open(url)
        XCTAssertTrue(opened)
        try await wait("testRouter.currentRoute.value.path === '/history'")
    }

    func testPlayerSandboxStackLimit() async throws {
        try await openApplication()
        let result = try await webView.callPageScript("""
        const worker = new Worker('/player-script-worker.js');
        const run = (id, code) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Worker timed out')), 15000);
            worker.onmessage = ({ data }) => { clearTimeout(timer); resolve(data); };
            worker.onerror = error => { clearTimeout(timer); reject(new Error(error.message)); };
            worker.postMessage({ id, code });
        });
        try {
            const failure = await run(1, 'function recurse() { return 1 + recurse() } return recurse()');
            const next = await run(2, 'return 42');
            return { error: failure.error, next: next.result };
        } finally { worker.terminate(); }
        """) as? [String: Any]
        XCTAssertTrue((result?["error"] as? String)?.contains("InternalError: stack overflow") == true, String(describing: result))
        XCTAssertEqual(result?["next"] as? Int, 42)
    }

    func testClipboardAndSceneShortcuts() async throws {
        try await openApplication()
        let previous = UIPasteboard.general.items
        defer { UIPasteboard.general.items = previous }
        let copied = try await webView.callPageScript("await Capacitor.Plugins.Clipboard.write({text: 'OpenTubeX Grüße 日本語'}); return await Capacitor.Plugins.Clipboard.read()") as? [String: String]
        XCTAssertEqual(copied?["value"], "OpenTubeX Grüße 日本語")
        XCTAssertEqual(UIPasteboard.general.string, "OpenTubeX Grüße 日本語")
        let scene = try XCTUnwrap(webView.window?.windowScene)
        let delegate = try XCTUnwrap(scene.delegate as? SceneDelegate)
        for _ in 0..<20 {
            if (UIApplication.shared.shortcutItems ?? []).contains(where: { $0.type == "downloads" }) { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        let shortcuts = UIApplication.shared.shortcutItems ?? []
        XCTAssertTrue(shortcuts.contains { $0.type == "downloads" })
        for (type, path) in [("history", "/history"), ("userplaylists", "/userplaylists"), ("refreshSubscriptions", "/subscriptions")] {
            let shortcut = try XCTUnwrap(shortcuts.first { $0.type == type }, type)
            var handled = false
            delegate.windowScene(scene, performActionFor: shortcut) { handled = $0 }
            XCTAssertTrue(handled)
            try await wait("testRouter.currentRoute.value.path === '\(path)'")
        }
    }

    func testNativeServices() async throws {
        try await openApplication()
        let keyboard = try await webView.callPageScript("return (await Capacitor.Plugins.IOSUi.getHardwareKeyboardState()).attached")
        XCTAssertNotNil(keyboard as? Bool)
        let usage = try await webView.callPageScript("return await Capacitor.Plugins.IOSStorage.getUsage()") as? [String: Any]
        XCTAssertGreaterThan(try XCTUnwrap((usage?["appDataBytes"] as? NSNumber)?.doubleValue), 0)
        let image = try await webView.callPageScript("return (await Capacitor.Plugins.Screenshot.take({ width: 320 })).dataUrl") as? String
        XCTAssertTrue(image?.hasPrefix("data:image/jpeg;base64,") == true)
        _ = try await webView.callPageScript("await Capacitor.Plugins.IOSMediaSession.update({state: {title: 'Native media test', duration: 120, position: 12, playbackState: 'paused', actions: ['play', 'seekto']}})")
        XCTAssertEqual(MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPMediaItemPropertyTitle] as? String, "Native media test")
        XCTAssertTrue(MPRemoteCommandCenter.shared().playCommand.isEnabled)
        XCTAssertFalse(MPRemoteCommandCenter.shared().nextTrackCommand.isEnabled)
        _ = try await webView.callPageScript("await Capacitor.Plugins.IOSMediaSession.clear()")
        XCTAssertNil(MPNowPlayingInfoCenter.default().nowPlayingInfo)
        XCTAssertFalse(MPRemoteCommandCenter.shared().playCommand.isEnabled)
        // The volume swipe and Pause When Muted read the volume during playback,
        // so reading it must leave WebKit's playback audio session alone.
        let volume = try await webView.callPageScript("return (await Capacitor.Plugins.IOSMediaSession.getMediaVolume()).volume") as? Double
        XCTAssertTrue((0...1).contains(try XCTUnwrap(volume)))
        XCTAssertEqual(AVAudioSession.sharedInstance().category, .playback)
        // Only losing the device that plays the audio pauses playback, not connecting one.
        _ = try await webView.callPageScript("window.audioOutputLostCount = 0; await Capacitor.Plugins.IOSMediaSession.addListener('audioOutputLost', () => { window.audioOutputLostCount++ })")
        let postRouteChange = { (reason: AVAudioSession.RouteChangeReason) in
            NotificationCenter.default.post(name: AVAudioSession.routeChangeNotification, object: nil,
                                            userInfo: [AVAudioSessionRouteChangeReasonKey: reason.rawValue])
        }
        postRouteChange(.newDeviceAvailable)
        // A bridge round trip resolves after any event the notification sent.
        _ = try await webView.callPageScript("await Capacitor.Plugins.IOSMediaSession.getMediaVolume()")
        let connectedCount = try await webView.evaluatePageScript("window.audioOutputLostCount") as? Int
        XCTAssertEqual(connectedCount, 0)
        postRouteChange(.oldDeviceUnavailable)
        try await wait("window.audioOutputLostCount === 1")
        let lostCount = try await webView.evaluatePageScript("window.audioOutputLostCount") as? Int
        XCTAssertEqual(lostCount, 1)
    }

    func testNowPlayingArtworkRejectsLocalDestinations() throws {
        XCTAssertTrue(isPublicArtworkURL(try XCTUnwrap(URL(string: "https://8.8.8.8/thumbnail.jpg"))))
        XCTAssertTrue(isPublicArtworkURL(try XCTUnwrap(URL(string: "https://[2001:4860:4860::8888]/thumbnail.jpg"))))
        for source in [
            "http://8.8.8.8/thumbnail.jpg", "https://user:password@8.8.8.8/thumbnail.jpg",
            "https://localhost/thumbnail.jpg", "https://127.1/thumbnail.jpg", "https://10.0.0.1/thumbnail.jpg",
            "https://172.16.0.1/thumbnail.jpg", "https://192.168.0.1/thumbnail.jpg", "https://169.254.1.1/thumbnail.jpg",
            "https://100.64.0.1/thumbnail.jpg", "https://[::1]/thumbnail.jpg", "https://[fc00::1]/thumbnail.jpg",
            "https://[fe80::1]/thumbnail.jpg", "https://[::ffff:192.168.0.1]/thumbnail.jpg", "https://[64:ff9b::a00:1]/thumbnail.jpg",
            "https://[64:ff9b:1::a00:1]/thumbnail.jpg"
        ] {
            XCTAssertFalse(isPublicArtworkURL(try XCTUnwrap(URL(string: source))), source)
        }
    }

    func testTouchSearchDismissal() async throws {
        try await openApplication()
        _ = try await webView.callPageScript("await testStore.dispatch('hideSettingsWindow')")
        try await wait("!document.querySelector('.settingsWindow')")
        _ = try await webView.callPageScript("await testRouter.push('/subscriptions')")
        // Phone layouts keep the input hidden until the search button is tapped.
        _ = try await evaluate("if (!document.querySelector('.topNav input').getClientRects().length) document.querySelector('.navSearchButton').click(); true")
        try await wait("document.querySelector('.topNav input').getClientRects().length > 0")
        _ = try await evaluate("document.querySelector('.topNav input').focus(); true")
        try await wait("document.activeElement?.matches('.topNav input') === true")
        _ = try await evaluate("document.querySelector('.routerView').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerType: 'touch'})); true")
        try await wait("document.activeElement?.matches('.topNav input') === false && !document.querySelector('.topNav .options .list')")
    }

    func testTouchSettingsControls() async throws {
        try await openApplication()
        _ = try await webView.callPageScript("await testStore.dispatch('hideSettingsWindow')")
        try await wait("!document.querySelector('.settingsWindow')")
        _ = try await evaluate("window.dispatchEvent(Object.assign(new Event('opentubex:hardware-keyboard'), {attached: false})); true")
        _ = try await webView.callPageScript("testStore.commit('setSettingsWindowSection', 'general'); await testStore.dispatch('showSettingsWindow')")
        // A category whose tab labels don't fit on one line, as on phones, lists its tabs instead.
        let behaviorTab = ".settingsSectionTabList [data-settings-subsection=behavior]"
        try await wait("!!document.querySelector('\(behaviorTab)') || !!document.querySelector('.settingsWindow .select-text')")
        // Touch WebKit may keep non-text focus on the body. Check that opening
        // settings avoids text-input focus after its initial focus requests.
        _ = try await webView.callPageScript("await new Promise(requestAnimationFrame)")
        let searchFocused = try await evaluate("document.activeElement?.matches('input, textarea')") as? Bool
        XCTAssertEqual(searchFocused, false)
        _ = try await evaluate("document.querySelector('\(behaviorTab)')?.click(); true")
        try await wait("!!document.querySelector('.settingsWindow .select-text')")
        // The label paints the custom switch; its native input stays invisible.
        let hiddenNativeSwitches = try await evaluate("Array.from(document.querySelectorAll('.settingsWindow .switch-input')).every(input => { const style = getComputedStyle(input); return style.opacity === '0' && style.appearance === 'none' })") as? Bool
        XCTAssertEqual(hiddenNativeSwitches, true)
        _ = try await evaluate("document.querySelector('.settingsWindow .select-text').click(); true")
        try await wait("!!document.querySelector('.mobileSheetEnabled[open] .phonePicker')")
        _ = try await evaluate("document.querySelector('.mobileSheetEnabled[open] .mobileSheetHeader button:last-child').click(); true")
        _ = try await webView.callPageScript("await testStore.dispatch('hideSettingsWindow')")
    }

    func testLandscapeSafeAreasAtMobileScales() async throws {
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "iPad multitasking window rotation requires simulator UI input")
        try await openApplication()
        _ = try await webView.callPageScript("await Capacitor.Plugins.ScreenOrientation.lock({type: 'landscape'})")
        try await wait("innerWidth > innerHeight")
        for scale in [75, 100, 125, 150] {
            _ = try await webView.callPageScript("await testStore.dispatch('updateUiScale', scale); await testRouter.push('/subscriptions')", arguments: ["scale": scale])
            try await wait("Math.abs(visualViewport.scale - \(Double(scale) / 100)) < 0.02")
            try await Task.sleep(nanoseconds: 200_000_000)
            let inset = try webView.safeAreaInsets.left
            let navigationLeft = try await evaluate("document.querySelector('.sideNav .navOption').getBoundingClientRect().left * visualViewport.scale") as? Double
            XCTAssertGreaterThanOrEqual(try XCTUnwrap(navigationLeft) + 1, inset, "Navigation overlaps cutout at \(scale)%")
            _ = try await evaluate("testStore.dispatch('showSettingsWindow'); true")
            try await wait("!!document.querySelector('.settingsWindowHeader')")
            let headerLeft = try await evaluate("document.querySelector('.settingsWindowHeader').getBoundingClientRect().left * visualViewport.scale") as? Double
            XCTAssertGreaterThanOrEqual(try XCTUnwrap(headerLeft) + 1, inset, "Settings overlaps cutout at \(scale)%")
        }
        _ = try await webView.callPageScript("await testStore.dispatch('updateUiScale', 100); await Capacitor.Plugins.ScreenOrientation.lock({type: 'portrait'}); await testRouter.push('/subscriptions')")
    }

    func testPortraitSafeAreasAtMobileScales() async throws {
        try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "iPad multitasking window rotation requires simulator UI input")
        try await openApplication()
        _ = try await webView.callPageScript("await Capacitor.Plugins.ScreenOrientation.lock({type: 'portrait'})")
        try await wait("innerHeight > innerWidth")
        for scale in [75, 100, 125, 150] {
            _ = try await webView.callPageScript("await testStore.dispatch('updateUiScale', scale); await testRouter.push('/subscriptions')", arguments: ["scale": scale])
            try await wait("Math.abs(visualViewport.scale - \(Double(scale) / 100)) < 0.02")
            try await Task.sleep(nanoseconds: 300_000_000)
            if try await evaluate("innerWidth <= 680") as? Bool == true {
                let bottom = try await evaluate("document.querySelector('.sideNav .navOption').getBoundingClientRect().bottom * visualViewport.scale") as? Double
                XCTAssertLessThanOrEqual(try XCTUnwrap(bottom), try webView.bounds.height - webView.safeAreaInsets.bottom + 1, "Navigation overlaps home indicator at \(scale)%")
            }
            let top = try await evaluate("document.querySelector('.topNav').getBoundingClientRect().top * visualViewport.scale") as? Double
            XCTAssertGreaterThanOrEqual(try XCTUnwrap(top) + 1, try webView.safeAreaInsets.top, "Header overlaps status bar at \(scale)%")
        }
        _ = try await webView.callPageScript("await testStore.dispatch('updateUiScale', 100)")
    }

    func testSettingsAtMobileScales() async throws {
        try await openApplication()
        _ = try await evaluate("testStore.dispatch('showSettingsWindow'); true")
        try await wait("!!document.querySelector('.settingsMenu')")
        for scale in [75, 100, 150] {
            _ = try await webView.callPageScript("await testStore.dispatch('updateUiScale', scale)", arguments: ["scale": scale])
            // WebKit can report the new scale before innerWidth catches up with the layout viewport.
            try await wait("Math.abs(visualViewport.scale - \(Double(scale) / 100)) < 0.02 && Math.abs(innerWidth - document.documentElement.clientWidth) <= 1")
            let overflow = try await evaluate("document.documentElement.scrollWidth > innerWidth + 1") as? Bool
            XCTAssertEqual(overflow, false, "Horizontal overflow at \(scale)%")
            let attachment = XCTAttachment(image: try await webView.takeSnapshot(configuration: nil))
            attachment.name = "iOS settings at \(scale)%"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        _ = try await webView.callPageScript("await testStore.dispatch('updateUiScale', 100)")
    }

    func testWakeLockAndBrightnessBridge() async throws {
        try await openApplication()
        let initialIdle = UIApplication.shared.isIdleTimerDisabled
        let initialBrightness = UIScreen.main.brightness
        defer {
            UIApplication.shared.isIdleTimerDisabled = initialIdle
            UIScreen.main.brightness = initialBrightness
        }
        _ = try await webView.callPageScript("await Capacitor.Plugins.KeepAwake.keepAwake()")
        XCTAssertTrue(UIApplication.shared.isIdleTimerDisabled)
        _ = try await webView.callPageScript("await Capacitor.Plugins.KeepAwake.allowSleep()")
        XCTAssertFalse(UIApplication.shared.isIdleTimerDisabled)
        _ = try await webView.callPageScript("await Capacitor.Plugins.ScreenBrightness.setBrightness({brightness: 0.4})")
        let brightness = try await webView.callPageScript("return (await Capacitor.Plugins.ScreenBrightness.getBrightness()).brightness") as? Double
        XCTAssertEqual(try XCTUnwrap(brightness), Double(UIScreen.main.brightness), accuracy: 0.02)
        #if targetEnvironment(simulator)
        // The simulator can acknowledge writes without changing screen brightness.
        UIScreen.main.brightness = 0.4
        print("Simulator brightness after direct UIKit write: \(UIScreen.main.brightness)")
        #else
        XCTAssertEqual(try XCTUnwrap(brightness), 0.4, accuracy: 0.02)
        #endif
        _ = try await webView.callPageScript("await Capacitor.Plugins.ScreenBrightness.setBrightness({brightness})", arguments: ["brightness": initialBrightness])
        XCTAssertEqual(UIScreen.main.brightness, initialBrightness, accuracy: 0.02)
    }

    func testApplicationAndDirectPlayback() async throws {
        try await openApplication()
        try await closeEarlierPlayers()
        _ = try await evaluate("testRouter.push('/search/cats'); true")
        try await wait("document.querySelectorAll('.ft-list-video, .ftListVideo, .videoThumbnail').length > 0", timeout: 90)
        _ = try await evaluate("testRouter.push('/watch/jNQXAC9IVRw'); true")
        try await waitForPlayback("!!iosVisibleVideo()", timeout: 90)
        try await waitForPlayback("iosVisibleVideo()?.readyState >= 2")
        _ = try await evaluate("iosVisibleVideo().play(); true")
        try await wait("iosVisibleVideo().currentTime > 2", timeout: 30)
        _ = try await evaluate("iosVisibleVideo().currentTime = 8; true")
        try await wait("iosVisibleVideo().currentTime >= 8 && !iosVisibleVideo().seeking", timeout: 30)
        _ = try await evaluate("iosVisibleVideo().pause(); true")
        let paused = try await evaluate("iosVisibleVideo().paused") as? Bool
        XCTAssertEqual(paused, true)
        let attachment = XCTAttachment(image: try await webView.takeSnapshot(configuration: nil))
        attachment.name = "iOS direct playback"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testLegacyFormatPlayback() async throws {
        try await openApplication()
        try await closeEarlierPlayers()
        let format = try await evaluate("testStore.getters.getDefaultVideoFormat") as? String ?? "dash"
        let fallback = try await evaluate("testStore.getters.getPlaybackEngineFallback") as? Bool ?? true
        let restore = {
            _ = try? await self.webView.callPageScript("await testStore.dispatch('updateDefaultVideoFormat', format); await testStore.dispatch('updatePlaybackEngineFallback', fallback)",
                                                       arguments: ["format": format, "fallback": fallback])
        }
        do {
            // Without the fallback, a stream the built-in engine can't play shows
            // an error instead of playing through yt-dlp.
            _ = try await webView.callPageScript("await testStore.dispatch('updateDefaultVideoFormat', 'legacy'); await testStore.dispatch('updatePlaybackEngineFallback', false)")
            _ = try await evaluate("testRouter.push('/watch/jNQXAC9IVRw?oneTimeTimestamp=0'); true")
            let loading = "Loading video jNQXAC9IVRw from built-in extraction:"
            try await waitForPlayback("iosTestMessages.some(message => message.startsWith('\(loading)'))")
            // Only the visionOS streams come with legacy formats. Without them, the video plays the SABR streams.
            let legacyFormatsExtracted = try await evaluate("""
                (() => {
                    const find = vnode => {
                        const watch = vnode?.component?.type?.name === 'Watch' && vnode.component.proxy
                        if (watch?.videoId === 'jNQXAC9IVRw') return watch
                        return (vnode?.component?.subTree && find(vnode.component.subTree)) ||
                            (Array.isArray(vnode?.children) ? vnode.children : []).map(find).find(Boolean)
                    }
                    return find(document.querySelector('#app').__vue_app__._container._vnode).legacyFormats.length > 0
                })()
                """) as? Bool
            try XCTSkipUnless(legacyFormatsExtracted == true, "YouTube served the SABR streams, which have no legacy formats")
            let legacy = try await evaluate("iosTestMessages.some(message => message.startsWith('\(loading) legacy'))") as? Bool
            XCTAssertEqual(legacy, true, "The player chose another format although legacy formats were extracted")
            // WebKit rejects googlevideo's progressive streams, so they play from the native media scheme
            try await waitForPlayback("iosVisibleVideo()?.currentSrc.startsWith('capacitor://localhost/_opentubex_media/') && iosVisibleVideo().readyState >= 2")
            _ = try await webView.callPageScript("await iosVisibleVideo().play()")
            try await wait("iosVisibleVideo().currentTime > 2", timeout: 30)
            _ = try await evaluate("iosVisibleVideo().currentTime = 8; true")
            try await wait("iosVisibleVideo().currentTime >= 8 && !iosVisibleVideo().seeking", timeout: 30)
            _ = try await evaluate("iosVisibleVideo().pause(); true")
        } catch {
            await restore()
            throw error
        }
        await restore()
    }

    /// Closes the players that earlier tests leave playing on in the mini player
    /// behind other pages, also one that docks only after the first check.
    /// Cached pages keep their hidden players, so tests then find their own
    /// player with `iosVisibleVideo()`.
    func closeEarlierPlayers() async throws {
        _ = try await webView.callPageScript("await testRouter.push('/subscriptions'); window.iosVisibleVideo = () => Array.from(document.querySelectorAll('video')).find(video => video.getBoundingClientRect().width > 0)")
        try await wait("(document.querySelector('.mobileMiniBarDismiss:not(:disabled), .scrollMiniDismiss')?.click(), !iosVisibleVideo())")
    }

    /// Waits for `ready`, but fails as soon as the visible tab shows a playback
    /// error, such as YouTube's IP block, instead of timing out without it.
    private func waitForPlayback(_ ready: String, timeout: TimeInterval = 120) async throws {
        let error = "document.querySelector('.tabContent[aria-hidden=false] .errorMessage')"
        try await wait("(\(ready)) || !!\(error)", timeout: timeout)
        if let message = try await evaluate("\(error)?.textContent") as? String {
            XCTFail("Playback startup failed: \(message)")
            throw NSError(domain: "PlaybackStartup", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
        }
    }

    /// Runs `body` with 360p as the default quality, which shows playback
    /// working as well as a higher one. CI reaches YouTube through a proxy on a
    /// home connection, and two simulators playing at 720p60 can exceed it.
    private func withLowPlaybackQuality(_ body: () async throws -> Void) async throws {
        let quality = try await evaluate("testStore.getters.getDefaultQuality") as? String ?? "720"
        _ = try await webView.callPageScript("await testStore.dispatch('updateDefaultQuality', '360')")
        do {
            try await body()
        } catch {
            _ = try? await webView.callPageScript("await testStore.dispatch('updateDefaultQuality', quality)", arguments: ["quality": quality])
            throw error
        }
        _ = try await webView.callPageScript("await testStore.dispatch('updateDefaultQuality', quality)", arguments: ["quality": quality])
    }

    func testPlaybackTabTeardown() async throws {
        try await openApplication()
        try await tracePlayback()
        _ = try await evaluate("window.iosLifecycleTabs = []; window.iosVisiblePlayer = () => document.querySelector('.tabContent[aria-hidden=false] video'); true")
        try await withLowPlaybackQuality {
            do {
                _ = try await evaluate("window.iosPreviousTabId = testStore.getters.getActiveTabId; document.querySelector('.capacitorTabletNewTab').click(); true")
                try await wait("testStore.getters.getActiveTabId !== iosPreviousTabId")
                _ = try await evaluate("iosLifecycleTabs.push(testStore.getters.getActiveTabId); testRouter.push('/watch/aqz-KE-bpKQ?oneTimeTimestamp=0'); true")
                try await waitForPlayback("iosVisiblePlayer()?.readyState >= 2")
                _ = try await webView.callPageScript("window.iosFirstTabPlayer = iosVisiblePlayer(); await iosFirstTabPlayer.play()")
                try await wait("iosFirstTabPlayer.currentTime > 1 && !iosFirstTabPlayer.paused", timeout: 30)
                _ = try await evaluate("window.iosPreviousTabId = testStore.getters.getActiveTabId; document.querySelector('.capacitorTabletNewTab').click(); true")
                try await wait("testStore.getters.getActiveTabId !== iosPreviousTabId")
                _ = try await evaluate("iosLifecycleTabs.push(testStore.getters.getActiveTabId); testRouter.push('/watch/jNQXAC9IVRw?oneTimeTimestamp=0'); true")
                try await wait("iosVisiblePlayer() !== iosFirstTabPlayer", timeout: 30)
                try await waitForPlayback("iosVisiblePlayer()?.readyState >= 2")
                _ = try await webView.callPageScript("window.iosSecondTabPlayer = iosVisiblePlayer(); await iosSecondTabPlayer.play()")
                try await wait("iosSecondTabPlayer.currentTime > 2 && !iosSecondTabPlayer.paused && iosFirstTabPlayer.paused && !iosFirstTabPlayer.ended", timeout: 30)
                let playing = try await evaluate("Array.from(document.querySelectorAll('video')).filter(video => !video.paused).length") as? Int
                XCTAssertEqual(playing, 1)
                _ = try await evaluate("Array.from(document.querySelectorAll('.capacitorTabletTabTarget')).find(tab => tab.dataset.tabId === iosLifecycleTabs[1]).closest('.capacitorTabletTab').querySelector('.capacitorTabletTabClose').click(); true")
                try await wait("!iosSecondTabPlayer.isConnected && iosSecondTabPlayer.paused", timeout: 15)
                _ = try await evaluate("Array.from(document.querySelectorAll('.capacitorTabletTabTarget')).find(tab => tab.dataset.tabId === iosLifecycleTabs[0]).click(); true")
                try await wait("iosVisiblePlayer() === iosFirstTabPlayer && iosFirstTabPlayer.readyState >= 2", timeout: 30)
                _ = try await webView.callPageScript("await iosFirstTabPlayer.play()")
                try await wait("!iosFirstTabPlayer.paused")
                _ = try await evaluate("Array.from(document.querySelectorAll('.capacitorTabletTabTarget')).find(tab => tab.dataset.tabId === iosLifecycleTabs[0]).closest('.capacitorTabletTab').querySelector('.capacitorTabletTabClose').click(); true")
                try await wait("!iosFirstTabPlayer.isConnected && iosFirstTabPlayer.paused && iosSecondTabPlayer.paused", timeout: 15)
            } catch {
                _ = try? await evaluate("for (const id of iosLifecycleTabs) { Array.from(document.querySelectorAll('.capacitorTabletTabTarget')).find(tab => tab.dataset.tabId === id)?.closest('.capacitorTabletTab').querySelector('.capacitorTabletTabClose')?.click(); } true")
                throw error
            }
        }
    }

    func testSustainedPlayback() async throws {
        try await openApplication()
        try await tracePlayback()
        try await withLowPlaybackQuality {
            try await closeEarlierPlayers()
            _ = try await webView.callPageScript("await testRouter.push('/watch/aqz-KE-bpKQ?oneTimeTimestamp=0')")
            try await waitForPlayback("iosVisibleVideo()?.readyState >= 2")
            _ = try await webView.callPageScript("window.iosSustainedPlayer = iosVisibleVideo(); await iosSustainedPlayer.play()")
            try await wait("iosSustainedPlayer.currentTime > 2 && iosSustainedPlayer.currentTime < 10", timeout: 30)
            // Leave the real player running without driving its JavaScript timers.
            try await Task.sleep(nanoseconds: 90_000_000_000)
            try await wait("iosVisibleVideo() === iosSustainedPlayer && iosSustainedPlayer.currentTime > 80 && !iosSustainedPlayer.paused", timeout: 1)
        }
    }
}

/// Timestamps a test web view's navigation callbacks and fixture server events
/// for failure messages, without changing how the navigation proceeds.
@MainActor
final class NavigationTrace: NSObject, WKNavigationDelegate {
    nonisolated let start = Date()
    private let lock = NSLock()
    nonisolated(unsafe) private var log: [String] = []
    private var observations: [NSKeyValueObservation] = []
    /// Further state to report, such as the fixture server's.
    var context: (() -> String)?

    init(_ view: WKWebView) {
        super.init()
        view.navigationDelegate = self
        observations = [
            view.observe(\.isLoading, options: [.new]) { [weak self] _, change in
                self?.record("isLoading \(change.newValue.map { "\($0)" } ?? "nil")")
            },
            view.observe(\.estimatedProgress, options: [.new]) { [weak self] _, change in
                self?.record("progress \(change.newValue.map { "\($0)" } ?? "nil")")
            }
        ]
    }

    nonisolated var events: [String] { lock.withLock { log } }

    nonisolated func record(_ event: String) {
        let line = String(format: "%.3f ", Date().timeIntervalSince(start)) + event
        lock.withLock { log.append(line) }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        record("didStartProvisionalNavigation")
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { record("didCommit") }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { record("didFinish") }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        record("didFail: \(error)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        record("didFailProvisionalNavigation: \(error)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { record("web content process terminated") }
}

/// WebKit waits forever for a script whose promise never settles. These fail
/// the test instead, before XCTest has to kill a hung test runner.
@MainActor
extension WKWebView {
    func callPageScript(_ body: String, arguments: [String: Any] = [:], timeout: TimeInterval = 120) async throws -> Any? {
        try await withPageScriptTimeout(timeout, body) {
            try await self.callAsyncJavaScript(body, arguments: arguments, in: nil, contentWorld: .page)
        }
    }

    func evaluatePageScript(_ script: String, timeout: TimeInterval = 120) async throws -> Any? {
        try await withPageScriptTimeout(timeout, script) { try await self.evaluateJavaScript(script) }
    }
}

struct PageScriptTimeout: LocalizedError {
    let script: String
    var errorDescription: String? { "Page script did not finish: \(script.prefix(300))" }
}

@MainActor
private func withPageScriptTimeout(_ timeout: TimeInterval, _ script: String,
                                   _ operation: @escaping @MainActor () async throws -> Any?) async throws -> Any? {
    let race = PageScriptRace()
    return try await withCheckedThrowingContinuation { continuation in
        race.continuation = continuation
        // Not a sleeping Task: cancelling one throws a CancellationError, which
        // XCTest can report instead of the error the test actually threw.
        let timer = DispatchWorkItem {
            MainActor.assumeIsolated { race.finish(.failure(PageScriptTimeout(script: script))) }
        }
        race.timer = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout, execute: timer)
        Task { @MainActor in
            do { race.finish(.success(try await operation())) } catch { race.finish(.failure(error)) }
        }
    }
}

/// Resumes with whichever finishes first, the script or its timeout.
@MainActor
private final class PageScriptRace {
    var continuation: CheckedContinuation<Any?, Error>?
    var timer: DispatchWorkItem?

    func finish(_ result: Result<Any?, Error>) {
        guard let continuation else { return }
        self.continuation = nil
        timer?.cancel()
        continuation.resume(with: result)
    }
}
