import XCTest
import Capacitor
import WebKit
@testable import App

extension AppTests {
    func testStorageUsageKeepsCacheAndAppFolderOutOfAppData() async throws {
        try await openApplication()
        func usage() async throws -> [String: Any] {
            let value = try await webView.callPageScript("return await Capacitor.Plugins.IOSStorage.getUsage()")
            return try XCTUnwrap(value as? [String: Any])
        }
        func bytes(_ usage: [String: Any], _ key: String) throws -> Double {
            try XCTUnwrap((usage[key] as? NSNumber)?.doubleValue, key)
        }
        let before = try await usage()
        let size = 8 * 1024 * 1024
        var files: [URL] = []
        defer { for file in files { try? FileManager.default.removeItem(at: file) } }
        // The app's folder in Files holds the downloads
        for search in [FileManager.SearchPathDirectory.cachesDirectory, .documentDirectory] {
            let directory = try XCTUnwrap(FileManager.default.urls(for: search, in: .userDomainMask).first)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let file = directory.appendingPathComponent(UUID().uuidString)
            files.append(file)
            try Data(repeating: 42, count: size).write(to: file)
        }
        let after = try await usage()
        XCTAssertEqual(try bytes(after, "cacheBytes") - bytes(before, "cacheBytes"), Double(size), accuracy: 1024 * 1024)
        XCTAssertEqual(try bytes(after, "appFolderBytes") - bytes(before, "appFolderBytes"), Double(size), accuracy: 1024)
        XCTAssertEqual(try bytes(after, "appDataBytes") - bytes(before, "appDataBytes"), 0, accuracy: 1024 * 1024)
        let libraryFiles = try XCTUnwrap(after["libraryFiles"] as? [String: Any])
        XCTAssertNotNil(libraryFiles["library-settings.sqlite"])
    }

    func testStorageUsageShowsAndDeletesPartialFilesNoDownloadUses() async throws {
        try await openApplication()
        func unfinished() async throws -> Double {
            let value = try await webView.callPageScript("return (await Capacitor.Plugins.IOSStorage.getUsage()).unfinishedDownloadBytes")
            return try XCTUnwrap((value as? NSNumber)?.doubleValue)
        }
        let before = try await unfinished()
        // No download has this ID, as after one was removed while its files were deleted.
        let staging = try XCTUnwrap(FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first)
            .appendingPathComponent("yt-dlp-downloads/\(Int32.max)", isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: staging) }
        let size = 4 * 1024 * 1024
        try Data(repeating: 7, count: size).write(to: staging.appendingPathComponent("video.mp4.part"))
        let seeded = try await unfinished()
        XCTAssertEqual(seeded - before, Double(size), accuracy: 1024)
        _ = try await webView.callPageScript("return await Capacitor.Plugins.YtDlp.deletePartialFiles()")
        XCTAssertFalse(FileManager.default.fileExists(atPath: staging.path))
        let after = try await unfinished()
        XCTAssertLessThanOrEqual(after, before)
    }

    func testPlaybackCacheKeepsLargePlaylistPreloadsUntilCacheClear() async throws {
        try await openApplication()
        let result = try await webView.callPageScript("""
            const cache = Capacitor.Plugins.YtDlp.cache
            const expiryTime = Date.now() + 3600000
            const videoIds = Array.from({ length: 150 }, (_, index) => `i${String(index).padStart(10, '0')}`)
            for (const [index, videoId] of videoIds.entries()) {
                await cache({ action: 'set', videoId, cacheKey: 'settings', expiryTime: expiryTime + index, maxEntryBytes: 5 * 1024 * 1024,
                    source: { manifestSrc: 'data:application/dash+xml;base64,PE1QRD4=', subtitlesIncluded: true } })
            }
            const status = cacheKey => cache({ action: 'usableUntil', videoIds, cacheKey, requireSubtitles: true }).then(result => result.usableUntil ?? null)
            const stored = await status('settings')
            const otherSettings = await status('other')
            const first = (await cache({ action: 'get', videoId: videoIds[0], cacheKey: 'settings' })).entry?.source?.manifestSrc ?? null
            const disabled = (await cache({ action: 'set', videoId: videoIds[0], cacheKey: 'settings', expiryTime, maxEntryBytes: 0, source: {} })).ok
            const afterDisabled = await status('settings')
            await cache({ action: 'set', videoId: videoIds[0], cacheKey: 'settings', expiryTime, maxEntryBytes: 5 * 1024 * 1024, source: { subtitlesIncluded: true } })
            await Capacitor.Plugins.IOSStorage.clearCache()
            return JSON.stringify({ stored: stored === expiryTime - 120000, otherSettings, first, disabled, afterDisabled, cleared: await status('settings') })
            """) as? String
        XCTAssertEqual(result, #"{"stored":true,"otherSettings":null,"first":"data:application/dash+xml;base64,PE1QRD4=","disabled":false,"afterDisabled":null,"cleared":null}"#)
    }

    func testLibraryDatabaseStoresTypedValuesLargeRowsAndRollsBack() async throws {
        try await openApplication()
        let result = try await webView.callPageScript("""
            const name = 'apptests'
            const library = Capacitor.Plugins.LibraryDatabase
            const run = (statements, transaction = false) => library.execute({ name, statements, transaction }).then(result => result.results)
            await library.drop({ name })
            await run([['CREATE TABLE docs (id PRIMARY KEY NOT NULL, data TEXT NOT NULL) WITHOUT ROWID']], true)
            // Large rows such as sync snapshots, and the non-NUL prefix of non-scalar IDs.
            const large = JSON.stringify({ value: 'x'.repeat(5 * 1024 * 1024) })
            await run([
                ['INSERT INTO docs VALUES (?, ?)', ['text', large]],
                ['INSERT INTO docs VALUES (?, ?)', [5, '{"n":1.5}']],
                ['INSERT INTO docs VALUES (?, ?)', [1700000000000, '{}']],
                ['INSERT INTO docs VALUES (?, ?)', ['\\u0001{"id":null}', '{}']],
            ], true)
            let rolledBack = false
            try {
                await run([['INSERT INTO docs VALUES (?, ?)', ['added', '{}']], ['INSERT INTO docs VALUES (?, ?)', [5, 'duplicate']]], true)
            } catch {
                rolledBack = true
            }
            const [summary, [[text]]] = await run([
                ["SELECT id, json_extract(data, '$.n') FROM docs ORDER BY typeof(id), id"],
                ['SELECT data FROM docs WHERE id = ?', ['text']],
            ])
            await library.drop({ name })
            return JSON.stringify({ rolledBack, summary, largeRow: text === large })
            """) as? String
        XCTAssertEqual(result, #"{"rolledBack":true,"summary":[[5,1.5],[1700000000000,null],["\u0001{\"id\":null}",null],["text",null]],"largeRow":true}"#)
    }

    /// Watch history, subscriptions, WebView data and downloads stay out of iCloud backups, as on Android.
    func testLibraryWebViewDataAndDownloadsAreExcludedFromBackups() async throws {
        try await openApplication()
        let manager = FileManager.default
        let library = manager.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        var directories = [
            try LibraryDatabase.directory(),
            manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("yt-dlp-downloads"),
            library.appendingPathComponent("WebKit"),
            manager.urls(for: .documentDirectory, in: .userDomainMask)[0],
        ]
        if let widgets = HomeWidgetStore.directory { directories.append(widgets) }
        // The simulator's own folders outside the app's containers are excluded too
        let containers = [URL(fileURLWithPath: NSHomeDirectory()), HomeWidgetStore.groupContainer].compactMap { $0?.standardizedFileURL.path }
        for directory in directories {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            var current = directory.standardizedFileURL
            var isExcluded = false
            while !isExcluded, containers.contains(where: { current.path.hasPrefix($0) && current.path != $0 }) {
                isExcluded = try current.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true
                current = current.deletingLastPathComponent()
            }
            XCTAssertTrue(isExcluded, "\(directory.path) is backed up")
        }
        // The app moves the share menu's settings of earlier versions into the widgets' folder.
        if let earlier = ShareActionStore.earlierConfigurationFile, let widgets = HomeWidgetStore.directory {
            let file = widgets.appendingPathComponent("share-menu.json")
            let saved = ShareActionStore.configuration() ?? ShareMenuConfiguration(playlistName: "", downloads: true, scope: nil)
            defer { try? ShareActionStore.save(saved) }
            let configuration = ShareMenuConfiguration(playlistName: "Earlier", downloads: false, scope: "separate-profile")
            try? manager.removeItem(at: file)
            try JSONEncoder().encode(configuration).write(to: earlier)
            BackupExclusion.apply()
            XCTAssertEqual(try earlier.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
            XCTAssertEqual(ShareActionStore.configuration(), configuration)
            try ShareActionStore.save(configuration)
            XCTAssertFalse(manager.fileExists(atPath: earlier.path))
            XCTAssertTrue(manager.fileExists(atPath: file.path))
            XCTAssertEqual(ShareActionStore.configuration(), configuration)
        }
    }

    func testFilesystemTemporaryFileRoundTrip() async throws {
        try await openApplication()
        let result = try await webView.callPageScript("""
            const filesystem = Capacitor.Plugins.Filesystem
            const options = { path: `filesystem-test-${crypto.randomUUID()}.txt`, directory: 'TEMPORARY' }
            const data = 'Temporary file: Grüß dich 👋'
            await filesystem.writeFile({ ...options, data, encoding: 'utf8' })
            try {
                const info = await filesystem.stat(options)
                const file = await filesystem.readFile({ ...options, encoding: 'utf8' })
                return file.data === data && info.type === 'file' && info.size === new TextEncoder().encode(data).length
            } finally {
                await filesystem.deleteFile(options)
            }
            """) as? Bool
        XCTAssertEqual(result, true)
    }

    func testUserRecordsSurviveReloadAndCacheClear() async throws {
        try await openApplication()
        let id = "ios-test-" + UUID().uuidString
        let videoId = String(UUID().uuidString.prefix(11))
        let arguments: [String: Any] = ["id": id, "videoId": videoId]
        _ = try await webView.callPageScript("""
        await testRouter.push('/subscriptions');
        const video = {videoId, title: 'iOS Grüße 日本語', author: 'Fixture', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
            published: Date.now(), lengthSeconds: 100, watchProgress: 37, isLive: false, isWatched: false, timeWatched: Date.now(), type: 'video'};
        await testStore.dispatch('createProfile', {_id: id, name: 'iOS Grüße 日本語', bgColor: '#112233',
            subscriptions: [{id: video.authorId, name: 'Fixture channel', thumbnail: ''}]});
        await testStore.dispatch('addPlaylist', {_id: id, playlistName: 'iOS Grüße 日本語', description: 'Persistence fixture', videos: [video]});
        await testStore.dispatch('updateHistory', video);
        await testStore.dispatch('updateSearchHistoryEntry', {_id: id, query: 'iOS Grüße 日本語 ' + id, lastUpdatedAt: Date.now()});
        localStorage.setItem(id, 'retained');
        await Capacitor.Plugins.IOSStorage.clearCache();
        """, arguments: arguments)
        _ = try await evaluate("window.iosRecordReloadMarker = true")
        try webView.reload()
        try await wait("window.iosRecordReloadMarker !== true")
        try await openApplication()
        let restored = try await webView.callPageScript("""
        await Promise.all(['grabAllProfiles', 'grabAllPlaylists', 'grabHistory', 'grabSearchHistoryEntries'].map(action => testStore.dispatch(action)));
        const profile = testStore.getters.getProfileList.find(profile => profile._id === id);
        const playlist = testStore.getters.getPlaylist(id);
        const history = testStore.getters.getHistoryCacheById[videoId];
        return {profile: profile?.name, subscription: profile?.subscriptions[0]?.id,
            playlist: playlist?.playlistName, video: playlist?.videos[0]?.videoId,
            progress: history?.watchProgress, title: history?.title,
            search: testStore.getters.getSearchHistoryEntries.some(entry => entry._id === id), local: localStorage.getItem(id)};
        """, arguments: arguments) as? [String: Any]
        XCTAssertEqual(restored?["profile"] as? String, "iOS Grüße 日本語")
        XCTAssertEqual(restored?["subscription"] as? String, "UCaaaaaaaaaaaaaaaaaaaaaa")
        XCTAssertEqual(restored?["playlist"] as? String, "iOS Grüße 日本語")
        XCTAssertEqual(restored?["video"] as? String, videoId)
        XCTAssertEqual(restored?["progress"] as? Int, 37)
        XCTAssertEqual(restored?["title"] as? String, "iOS Grüße 日本語")
        XCTAssertEqual(restored?["search"] as? Bool, true)
        XCTAssertEqual(restored?["local"] as? String, "retained")
        _ = try await webView.callPageScript("""
        await testStore.dispatch('removeProfile', id);
        await testStore.dispatch('removePlaylist', id);
        await testStore.dispatch('removeFromHistory', videoId);
        await testStore.dispatch('removeSearchHistoryEntry', id);
        localStorage.removeItem(id);
        """, arguments: arguments)
    }

    func testFilePickerRejectsOtherPresentedDialog() async throws {
        try await openApplication()
        let controller = try XCTUnwrap(rootController as? OpenTubeXViewController)
        let dialog = UIAlertController(title: "Native modal fixture", message: "Another dialog owns presentation", preferredStyle: .alert)
        try await waitForNative { controller.presentedViewController == nil }
        controller.present(dialog, animated: false)
        try await waitForNative { dialog.presentingViewController != nil && !dialog.isBeingPresented }
        let result = try await webView.callPageScript("""
        return await Promise.race([
            Capacitor.Plugins.IOSStorage.saveFile({fileName: 'modal-test.json', data: btoa('{}')}).then(() => 'resolved').catch(() => 'rejected'),
            new Promise(resolve => setTimeout(() => resolve('pending'), 1000))
        ]);
        """) as? String
        // Clean up the pending fixture too if the rejection regression fails.
        if result == "pending" {
            (controller.bridge?.plugin(withName: "IOSStorage") as? IOSStoragePlugin)?.documentPickerWasCancelled(UIDocumentPickerViewController(forOpeningContentTypes: []))
        }
        try await dismiss(dialog)
        XCTAssertEqual(result, "rejected", "File export must reject instead of hanging behind a different native dialog")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil))
        XCTAssertFalse(files.compactMap { $0 as? URL }.contains { $0.lastPathComponent == "modal-test.json" })
        _ = try await evaluate("window.iosModalRetry = 'pending'; Capacitor.Plugins.IOSStorage.chooseDirectory().then(result => iosModalRetry = result.path); true")
        try await waitForNative { controller.presentedViewController != nil }
        let picker = try XCTUnwrap(controller.presentedViewController as? UIDocumentPickerViewController)
        picker.delegate?.documentPickerWasCancelled?(picker)
        try await dismiss(picker)
        try await wait("iosModalRetry === null")
    }

    func testFileExportCancellation() async throws {
        try await openApplication()
        _ = try await evaluate("window.iosFileResult = null; Capacitor.Plugins.IOSStorage.saveFile({fileName: 'opentubex-test.json', data: btoa('{}')}).then(result => window.iosFileResult = result); true")
        let controller = try rootController
        try await waitForNative { controller.presentedViewController != nil }
        let picker = try XCTUnwrap(controller.presentedViewController as? UIDocumentPickerViewController)
        let files = try XCTUnwrap(FileManager.default.enumerator(at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil))
        let exported = try XCTUnwrap(files.compactMap { $0 as? URL }.first { $0.lastPathComponent == "opentubex-test.json" })
        XCTAssertEqual(try String(contentsOf: exported, encoding: .utf8), "{}")
        picker.delegate?.documentPickerWasCancelled?(picker)
        try await dismiss(picker)
        try await wait("window.iosFileResult?.saved === false")
        XCTAssertFalse(FileManager.default.fileExists(atPath: exported.path))
    }

    private func openDataSettings() async throws {
        try await openApplication()
        _ = try await webView.callPageScript("for (const video of document.querySelectorAll('video')) video.pause(); await testRouter.push('/subscriptions'); testStore.commit('setSettingsWindowSection', 'data'); await testStore.dispatch('showSettingsWindow')")
        try await wait("!!\(settingsButton(named: "Import settings"))")
    }

    /// A JavaScript expression for the button a user finds by this accessible name.
    /// Data settings give their tiles' short Import and Export labels a fuller ARIA name.
    private func settingsButton(named name: String, in container: String = ".settingsWindow") -> String {
        let literal = String(decoding: try! JSONEncoder().encode(name), as: UTF8.self)
        return "Array.from(document.querySelectorAll('\(container) button')).find(button => (button.getAttribute('aria-label') ?? button.textContent).trim() === \(literal))"
    }

    private func importFixture(_ data: Data, name: String, action: String) async throws {
        // Exercise WebKit's file-input path and the real importer. Native picker
        // presentation and cancellation are covered separately.
        _ = try await webView.callPageScript("""
        const originalClick = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {
            if (this.type !== 'file') return originalClick.call(this);
            HTMLInputElement.prototype.click = originalClick;
            const transfer = new DataTransfer();
            transfer.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name));
            this.files = transfer.files;
            this.dispatchEvent(new Event('change'));
            window.dispatchEvent(new Event('focus'));
        };
        try {
            const button = Array.from(document.querySelectorAll('.settingsWindow button')).find(button => (button.getAttribute('aria-label') ?? button.textContent).trim() === action);
            if (!button) throw new Error('Import button missing: ' + action);
            button.click();
        } finally {
            HTMLInputElement.prototype.click = originalClick;
        }
        """, arguments: ["data": data.base64EncodedString(), "name": name, "action": action])
    }

    func testSettingsFileImportValidation() async throws {
        try await openDataSettings()
        let original = try await evaluate("testStore.getters.getRememberHistory") as? Bool ?? true
        do {
            _ = try await webView.callPageScript("await testStore.dispatch('updateRememberHistory', true)")
            let mixed = "\n{broken\n{\"_id\":\"rememberHistory\",\"value\":false}\nnull\n"
            try await importFixture(Data(mixed.utf8), name: "settings.db", action: "Import settings")
            try await wait("testStore.getters.getRememberHistory === false && Array.from(document.querySelectorAll('.toast')).some(toast => toast.textContent.includes('Invalid JSON at row 2'))")
            try await importFixture(Data("\u{FEFF}{\"rememberHistory\":true}".utf8), name: "settings.json", action: "Import settings")
            try await wait("testStore.getters.getRememberHistory === true")
            try await wait("!Array.from(document.querySelectorAll('.toast')).some(toast => toast.textContent.includes('All settings have been successfully imported'))")
            try await importFixture(Data("{\"_id\":\"rememberHistory\"}".utf8), name: "invalid.db", action: "Import settings")
            try await wait("Array.from(document.querySelectorAll('.toast')).some(toast => toast.textContent.includes('Unable to read file'))")
            let unchanged = try await evaluate("testStore.getters.getRememberHistory === true && !Array.from(document.querySelectorAll('.toast')).some(toast => toast.textContent.includes('All settings have been successfully imported'))") as? Bool
            XCTAssertEqual(unchanged, true)
        } catch {
            _ = try? await webView.callPageScript("await testStore.dispatch('updateRememberHistory', original); await testStore.dispatch('hideSettingsWindow')", arguments: ["original": original])
            throw error
        }
        _ = try await webView.callPageScript("await testStore.dispatch('updateRememberHistory', original); await testStore.dispatch('hideSettingsWindow')", arguments: ["original": original])
    }

    func testUnifiedBackupNativeExportAndWebKitImport() async throws {
        try await openDataSettings()
        let id = "ios-backup-" + UUID().uuidString
        let videoId = String(UUID().uuidString.prefix(11))
        let originalHistorySetting = try await evaluate("testStore.getters.getRememberHistory") as? Bool ?? true
        let arguments: [String: Any] = ["id": id, "videoId": videoId]
        func cleanup() async {
            _ = try? await webView.callPageScript("""
            await testStore.dispatch('removeProfile', id);
            await testStore.dispatch('removePlaylist', id);
            await testStore.dispatch('removeFromHistory', videoId);
            for (const entry of testStore.getters.getSearchHistoryEntries.filter(entry => entry.query === 'Backup Grüße 日本語 ' + id)) {
                await testStore.dispatch('removeSearchHistoryEntry', entry._id);
            }
            await testStore.dispatch('hideSettingsWindow');
            """, arguments: arguments)
            _ = try? await webView.callPageScript("await testStore.dispatch('updateRememberHistory', original)", arguments: ["original": originalHistorySetting])
        }
        do {
            _ = try await webView.callPageScript("""
            const video = {videoId, title: 'Backup Grüße 日本語', author: 'Fixture', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
                published: Date.now(), lengthSeconds: 100, watchProgress: 37.25, isLive: false, isWatched: false, timeWatched: Date.now(), type: 'video'};
            await testStore.dispatch('createProfile', {_id: id, name: 'Backup Grüße 日本語', bgColor: '#112233', subscriptions: [{id: video.authorId, name: 'Fixture channel', thumbnail: ''}]});
            await testStore.dispatch('addPlaylist', {_id: id, playlistName: 'Backup Grüße 日本語', description: 'Native backup fixture', videos: [video]});
            await testStore.dispatch('updateHistory', video);
            await testStore.dispatch('updateSearchHistoryEntry', {_id: id, query: 'Backup Grüße 日本語 ' + id, lastUpdatedAt: Date.now()});
            await testStore.dispatch('updateRememberHistory', false);
            \(settingsButton(named: "Export backup")).click();
            """, arguments: arguments)
            let exportSelected = settingsButton(named: "Export selected data", in: ".settingsSubpageContent")
            try await wait("\(exportSelected)?.disabled === false")
            _ = try await evaluate("\(exportSelected).click(); true")
            let controller = try rootController
            try await waitForNative { controller.presentedViewController != nil }
            let picker = try XCTUnwrap(controller.presentedViewController as? UIDocumentPickerViewController)
            let files = try XCTUnwrap(FileManager.default.enumerator(at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil))
            let exported = try XCTUnwrap(files.compactMap { $0 as? URL }.first { $0.lastPathComponent.hasPrefix("opentubex-backup-") && $0.pathExtension == "zip" })
            let archive = try Data(contentsOf: exported)
            XCTAssertEqual(Array(archive.prefix(4)), [0x50, 0x4b, 0x03, 0x04])
            picker.delegate?.documentPickerWasCancelled?(picker)
            try await dismiss(picker)
            XCTAssertFalse(FileManager.default.fileExists(atPath: exported.path))
            _ = try await evaluate("document.querySelector('.settingsWindow .settingsBackButton').click(); true")
            try await wait("!document.querySelector('.settingsSubpageContent')")
            _ = try await webView.callPageScript("""
            await testStore.dispatch('removeProfile', id);
            await testStore.dispatch('removePlaylist', id);
            await testStore.dispatch('removeFromHistory', videoId);
            await testStore.dispatch('removeSearchHistoryEntry', id);
            await testStore.dispatch('updateRememberHistory', true);
            """, arguments: arguments)
            let removed = try await webView.callPageScript("""
            return !testStore.getters.getProfileList.some(profile => profile._id === id)
                && !testStore.getters.getPlaylist(id)
                && !testStore.getters.getHistoryCacheById[videoId]
                && !testStore.getters.getSearchHistoryEntries.some(entry => entry.query === 'Backup Grüße 日本語 ' + id)
                && testStore.getters.getRememberHistory === true;
            """, arguments: arguments) as? Bool
            XCTAssertEqual(removed, true, "Fixtures must be absent before testing restoration")
            try await importFixture(archive, name: "native-backup.zip", action: "Import backup")
            let importSelected = settingsButton(named: "Import selected data", in: ".settingsSubpageContent")
            try await wait("!!\(importSelected)")
            _ = try await evaluate("\(importSelected).click(); true")
            try await wait("Array.from(document.querySelectorAll('.toast')).some(toast => toast.textContent.includes('Backup imported successfully'))")
            let restored = try await webView.callPageScript("""
            const profile = testStore.getters.getProfileList.find(profile => profile._id === id);
            return {profile: profile?.name, subscription: profile?.subscriptions[0]?.id,
                playlist: testStore.getters.getPlaylist(id)?.videos[0]?.videoId,
                progress: testStore.getters.getHistoryCacheById[videoId]?.watchProgress,
                search: testStore.getters.getSearchHistoryEntries.some(entry => entry.query === 'Backup Grüße 日本語 ' + id),
                rememberHistory: testStore.getters.getRememberHistory};
            """, arguments: arguments) as? [String: Any]
            XCTAssertEqual(restored?["profile"] as? String, "Backup Grüße 日本語")
            XCTAssertEqual(restored?["subscription"] as? String, "UCaaaaaaaaaaaaaaaaaaaaaa")
            XCTAssertEqual(restored?["playlist"] as? String, videoId)
            XCTAssertEqual(restored?["progress"] as? Double, 37.25)
            XCTAssertEqual(restored?["search"] as? Bool, true)
            XCTAssertEqual(restored?["rememberHistory"] as? Bool, false)
        } catch {
            await cleanup()
            throw error
        }
        await cleanup()
    }

    func testLargeFileExportAndCleanup() async throws {
        try await openApplication()
        _ = try await webView.callPageScript("""
        const blob = new Blob(['Grüße ', 'x'.repeat(16 * 1024 * 1024)], {type: 'text/plain;charset=utf-8'});
        const data = await new Promise((resolve, reject) => {
            const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.onerror = reject; reader.readAsDataURL(blob);
        });
        window.iosLargeFile = 'pending';
        Capacitor.Plugins.IOSStorage.saveFile({fileName: 'ios-large-export.txt', data}).then(result => iosLargeFile = result.saved).catch(error => iosLargeFile = error.message);
        """)
        let controller = try rootController
        try await waitForNative { controller.presentedViewController != nil }
        let picker = try XCTUnwrap(controller.presentedViewController as? UIDocumentPickerViewController)
        let files = try XCTUnwrap(FileManager.default.enumerator(at: FileManager.default.temporaryDirectory, includingPropertiesForKeys: nil))
        let exported = try XCTUnwrap(files.compactMap { $0 as? URL }.first { $0.lastPathComponent == "ios-large-export.txt" })
        let attributes = try FileManager.default.attributesOfItem(atPath: exported.path)
        XCTAssertEqual((attributes[.size] as? NSNumber)?.intValue, 16 * 1024 * 1024 + 8)
        let handle = try FileHandle(forReadingFrom: exported)
        XCTAssertEqual(String(data: try XCTUnwrap(try handle.read(upToCount: 8)), encoding: .utf8), "Grüße ")
        try handle.close()
        picker.delegate?.documentPickerWasCancelled?(picker)
        try await dismiss(picker)
        try await wait("iosLargeFile === false")
        XCTAssertFalse(FileManager.default.fileExists(atPath: exported.path))
    }

    func testFilesOfTheSameNameAreKeptInTheChosenFolder() async throws {
        try await openApplication()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let bookmark = try directory.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
        let reference = try JSONSerialization.data(withJSONObject: ["name": "Screenshots", "bookmark": bookmark.base64EncodedString()])
        let saved = try await webView.callPageScript("""
        const results = [];
        for (const content of ['first', 'second', 'third']) {
            results.push((await Capacitor.Plugins.IOSStorage.saveFile({ fileName: 'shot.png', data: btoa(content), directory })).saved);
        }
        return results;
        """, arguments: ["directory": String(decoding: reference, as: UTF8.self)]) as? [Bool]
        XCTAssertEqual(saved, [true, true, true])
        for (name, content) in [("shot.png", "first"), ("shot (1).png", "second"), ("shot (2).png", "third")] {
            XCTAssertEqual(try String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8), content)
        }
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: directory.path).count, 3)
    }

    func testFileValidationAndConcurrentPicker() async throws {
        try await openApplication()
        let errors = try await webView.callPageScript("""
        const inputs = [
            { fileName: '../outside.json', data: btoa('{}') },
            { fileName: '..', data: btoa('{}') },
            { fileName: 'invalid.json', data: 'not base64!' },
            { fileName: 'denied.json', data: btoa('{}'), directory: '{}' }
        ];
        return await Promise.all(inputs.map(async input => {
            try { await Capacitor.Plugins.IOSStorage.saveFile(input); return false; }
            catch { return true; }
        }));
        """) as? [Bool]
        XCTAssertEqual(errors, [true, true, true, true])
        _ = try await evaluate("window.iosDirectoryResult = 'pending'; Capacitor.Plugins.IOSStorage.chooseDirectory().then(result => iosDirectoryResult = result.path); true")
        let controller = try rootController
        try await waitForNative { controller.presentedViewController != nil }
        let picker = try XCTUnwrap(controller.presentedViewController as? UIDocumentPickerViewController)
        let busy = try await webView.callPageScript("try { await Capacitor.Plugins.IOSStorage.saveFile({fileName: 'busy.json', data: btoa('{}')}); return false; } catch (error) { return error.message.includes('already open'); }") as? Bool
        XCTAssertEqual(busy, true)
        XCTAssertTrue(controller.presentedViewController === picker)
        picker.delegate?.documentPickerWasCancelled?(picker)
        try await dismiss(picker)
        try await wait("iosDirectoryResult === null")
    }

    func testSharePresentationAndCancellation() async throws {
        try await openApplication()
        _ = try await evaluate("window.iosShareResult = 'pending'; Capacitor.Plugins.Share.share({title: 'OpenTubeX test', text: 'Native share test', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw'}).then(() => iosShareResult = 'shared').catch(error => iosShareResult = error.message); true")
        let controller = try rootController
        try await waitForNative { controller.presentedViewController != nil }
        let share = try XCTUnwrap(controller.presentedViewController as? UIActivityViewController)
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCTAssertNotNil(share.popoverPresentationController?.sourceView)
        }
        share.completionWithItemsHandler?(nil, false, nil, nil)
        try await dismiss(share)
        try await wait("iosShareResult === 'Share canceled'")
    }
}
