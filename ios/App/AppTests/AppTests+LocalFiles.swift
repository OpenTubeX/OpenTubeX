import XCTest
import Capacitor
import WebKit
@testable import App

extension AppTests {
    private func copyFixture(to folder: URL, as name: String) throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(name)
        try FileManager.default.copyItem(at: XCTUnwrap(Bundle(for: Self.self).url(forResource: "fixture", withExtension: "mp4")), to: file)
        return file
    }

    func testFileOfAnotherAppPlaysAndStaysOutOfTheHistory() async throws {
        try await openApplication()
        let file = LocalFileRegistry.inbox.appendingPathComponent("Holiday #1.mp4")
        try? FileManager.default.removeItem(at: file)
        defer { try? FileManager.default.removeItem(at: file) }
        _ = try copyFixture(to: LocalFileRegistry.inbox, as: file.lastPathComponent)
        addTeardownBlock { @MainActor [weak self] in
            _ = try? await self?.webView.callPageScript("await testRouter.push('/subscriptions'); localStorage.removeItem('opentubex-local-files'); await Capacitor.Plugins.LocalFiles.keepOnly({ids:[]})")
        }
        IOSLocalFilesPlugin.open([file])
        try await wait("testRouter.currentRoute.value.path === '/external-media' && document.querySelector('.externalMedia video')?.readyState >= 2")
        let source = try await evaluate("document.querySelector('.externalMedia video').currentSrc") as? String
        XCTAssertEqual(source?.hasPrefix("capacitor://localhost/_opentubex_media/"), true)
        let title = try await evaluate("document.querySelector('.externalMedia h1')?.textContent.trim()") as? String
        XCTAssertEqual(title, "Holiday #1")
        let recent = try await evaluate("JSON.parse(localStorage.getItem('opentubex-local-files')).map(file => file.name)") as? [String]
        XCTAssertEqual(recent?.first, "Holiday #1.mp4")
        let isInHistory = try await evaluate("testStore.getters.getHistoryCacheSorted.some(entry => JSON.stringify(entry).includes('Holiday'))") as? Bool
        XCTAssertEqual(isInHistory, false)

        // Clearing the recent files must not delete the copy that plays
        _ = try await webView.callPageScript("await testStore.dispatch('removeAllHistory')")
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))

        // The page asks for the file again once it is gone
        let id = try await evaluate("testRouter.currentRoute.value.query.url.slice('local:'.length)") as? String
        try FileManager.default.removeItem(at: file)
        let gone = try await webView.callPageScript("return await Capacitor.Plugins.LocalFiles.open({id})", arguments: ["id": XCTUnwrap(id)]) as? [String: Any]
        XCTAssertNil(gone?["file"])
    }

    /// The next start of the app reads the registry again.
    func testLocalFileRegistryKeepsAccessAndDeletesOnlyItsOwnCopies() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("local-files-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let own = try copyFixture(to: folder.appendingPathComponent("Season 1"), as: "Episode 1.mp4")
        let copyName = "\(UUID().uuidString).mp4"
        let copy = try copyFixture(to: LocalFileRegistry.inbox, as: copyName)
        defer { try? FileManager.default.removeItem(at: copy) }
        let saved = folder.appendingPathComponent("local-files.json")

        let registry = LocalFileRegistry(file: saved)
        let inFolder = registry.add(bookmark: try folder.bookmarkData(options: .minimalBookmark), path: "Season 1/Episode 1.mp4")
        let shared = registry.add(bookmark: try copy.bookmarkData(options: .minimalBookmark), copy: copyName)
        let unsaved = registry.add(bookmark: try own.bookmarkData(options: .minimalBookmark))
        try registry.remember([inFolder, shared])

        let restarted = LocalFileRegistry(file: saved)
        XCTAssertEqual(restarted.locate(inFolder)?.file.resolvingSymlinksInPath(), own.resolvingSymlinksInPath())
        XCTAssertEqual(restarted.locate(shared)?.file.lastPathComponent, copyName)
        XCTAssertNil(restarted.locate(unsaved))

        try restarted.keepOnly([])
        XCTAssertTrue(FileManager.default.fileExists(atPath: own.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: copy.path))
        XCTAssertNil(LocalFileRegistry(file: saved).locate(inFolder))
    }
}
